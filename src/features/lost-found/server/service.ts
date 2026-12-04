import { byNewestFirst, matchesFilters } from "../filters";
import {
  canDecideClaimForPost,
  canEditPost,
  canReadClaims,
  canSetPostStatus,
  canSubmitClaim,
  canViewPost,
  isPublicPost,
  claimStatusesAfterAccept,
  LostFoundError,
  postStatusAfterReject,
  requireViewer,
} from "../rules";
import type {
  LostFoundClaim,
  LostFoundPost,
  NewClaimInput,
  NewPostInput,
  PostDetail,
  PostFilters,
  PostListItem,
  PostSummary,
  Viewer,
} from "../types";
import { validateImageUpload } from "../image";
import type { LostFoundRepository } from "./repository";
import { isValidImageKey, type ImageStorage, type StoredImage } from "./storage";

export interface LostFoundServiceDeps {
  repository: LostFoundRepository;
  /** Session adapter; returns null until `feat/auth-and-roles` is merged. */
  currentViewer: () => Promise<Viewer | null>;
  now: () => Date;
  nextId: () => string;
  /** Omitted by the storage-agnostic rule tests; `attachImage` needs it. */
  storage?: ImageStorage;
}

/**
 * Composition root of the module: rules own the decisions, the repository owns
 * storage, this service is the only thing pages and route handlers call.
 *
 * Everything that depends on "who is asking" goes through `currentViewer`, so a
 * test can call the same service with a different viewer and assert LF-AC-06
 * (private claims) and LF-AC-08 (foreign posts are read-only) without a server.
 */
export function createLostFoundService({
  repository,
  currentViewer,
  now,
  nextId,
  storage,
}: LostFoundServiceDeps) {
  return {
    /** Public list with search, kind and category filters applied. */
    async listPosts(filters: PostFilters): Promise<PostListItem[]> {
      const posts = (await repository.listPosts())
        .filter((post) => isPublicPost(post) && matchesFilters(post, filters))
        .sort(byNewestFirst);
      const counts = await repository.countClaims(posts.map((post) => post.id));
      return posts.map((post) => ({ ...post, claimCount: counts.get(post.id) ?? 0 }));
    },

    async listMyPosts(): Promise<PostListItem[]> {
      const viewer = requireViewer(await currentViewer());
      const mine = (await repository.listPosts())
        .filter((post) => post.authorId === viewer.id)
        .sort(byNewestFirst);
      const counts = await repository.countClaims(mine.map((post) => post.id));
      return mine.map((post) => ({ ...post, claimCount: counts.get(post.id) ?? 0 }));
    },

    /** `null` claims mean "you may not read them", not "there are none". */
    async getPost(postId: string): Promise<PostDetail> {
      const viewer = await currentViewer();
      const post = await repository.getPost(postId);
      if (!post || !canViewPost(post, viewer)) {
        throw new LostFoundError("NOT_FOUND", "This post is not available.");
      }
      const claims = canReadClaims(post, viewer)
        ? await repository.listClaimsForPost(postId)
        : null;
      const claimCount = claims
        ? claims.length
        : ((await repository.countClaims([postId])).get(postId) ?? 0);
      return { post, claimCount, claims };
    },

    async createPost(input: NewPostInput): Promise<LostFoundPost> {
      const viewer = requireViewer(await currentViewer());
      const at = now();
      const occurredAt = new Date(input.occurredAt);
      if (Number.isNaN(occurredAt.getTime())) {
        throw new LostFoundError("VALIDATION_ERROR", "Use a valid date and time.");
      }
      if (occurredAt.getTime() > at.getTime()) {
        throw new LostFoundError("VALIDATION_ERROR", "The date cannot be in the future.");
      }

      const timestamp = at.toISOString();
      return repository.createPost({
        id: nextId(),
        authorId: viewer.id,
        authorName: viewer.name,
        kind: input.kind,
        category: input.category,
        title: input.title,
        description: input.description,
        location: input.location,
        occurredAt: occurredAt.toISOString(),
        status: "OPEN",
        image: input.image,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    },

    async submitClaim(postId: string, input: NewClaimInput): Promise<LostFoundClaim> {
      const viewer = requireViewer(await currentViewer());
      const at = now().toISOString();
      const claim: LostFoundClaim = {
        id: nextId(),
        postId,
        claimantId: viewer.id,
        claimantName: viewer.name,
        message: input.message,
        status: "PENDING",
        createdAt: at,
        decidedAt: null,
      };

      return repository.transaction(async (tx) => {
        const post = await tx.getPost(postId);
        if (!post || !canViewPost(post, viewer)) {
          throw new LostFoundError("NOT_FOUND", "This post is not available.");
        }
        if (!canSubmitClaim(post, viewer)) {
          throw new LostFoundError("FORBIDDEN", "This item cannot be claimed right now.");
        }

        // Lock the post row first so concurrent claim submissions and claim
        // approvals serialize on the same post in PostgreSQL.
        await tx.updatePost(
          postId,
          { status: "CLAIM_PENDING", updatedAt: at },
          { activeOnly: true },
        );

        const existing = await tx.listClaimsForPost(postId);
        if (existing.some((item) => item.status === "APPROVED")) {
          throw new LostFoundError("FORBIDDEN", "This item has already been claimed.");
        }
        const mine = existing.find(
          (item) => item.claimantId === viewer.id && item.status === "PENDING",
        );
        if (mine) throw new LostFoundError("CONFLICT", "You already sent a claim for this item.");

        try {
          return await tx.createClaim(claim);
        } catch (error) {
          if (
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "P2002"
          ) {
            throw new LostFoundError("CONFLICT", "You already sent a claim for this item.");
          }
          throw error;
        }
      });
    },

    /**
     * Accepting a claim hands the item over but does not finish the post: the
     * author still marks it RESOLVED after the actual handover (FR-LF-06).
     */
    async decideClaim(
      claimId: string,
      decision: "ACCEPT" | "REJECT",
    ): Promise<{ claim: LostFoundClaim; post: LostFoundPost }> {
      const viewer = requireViewer(await currentViewer());
      const claim = await repository.getClaim(claimId);
      if (!claim) throw new LostFoundError("NOT_FOUND", "This claim is not available.");
      const post = await repository.getPost(claim.postId);
      if (!post || !canViewPost(post, viewer)) {
        throw new LostFoundError("NOT_FOUND", "This claim is not available.");
      }
      if (!canDecideClaimForPost(post, claim, viewer)) {
        throw new LostFoundError("FORBIDDEN", "Only the author can answer this claim.");
      }

      const at = now().toISOString();
      return repository.transaction(async (tx) => {
        // Lock the active post row first; rejects with NOT_FOUND if closed concurrently.
        await tx.updatePost(post.id, { updatedAt: at }, { activeOnly: true });

        const freshClaim = await tx.getClaim(claimId);
        if (!freshClaim) throw new LostFoundError("NOT_FOUND", "This claim is not available.");
        if (freshClaim.status !== "PENDING") {
          throw new LostFoundError("CONFLICT", "This claim has already been decided.");
        }

        if (decision === "ACCEPT") {
          const siblings = await tx.listClaimsForPost(post.id);
          if (siblings.some((sibling) => sibling.id !== claimId && sibling.status === "APPROVED")) {
            throw new LostFoundError("FORBIDDEN", "This item has already been claimed.");
          }
          const accepted = await tx.updateClaim(
            claimId,
            { status: "APPROVED", decidedAt: at },
            { pendingOnly: true },
          );
          for (const [id, status] of claimStatusesAfterAccept(siblings, claimId)) {
            if (id === claimId) continue;
            await tx.updateClaim(id, { status, decidedAt: at }, { pendingOnly: true });
          }
          const updated = await tx.updatePost(
            post.id,
            { status: "CLAIM_PENDING", updatedAt: at },
            { activeOnly: true },
          );
          return { claim: accepted, post: updated };
        }

        const rejected = await tx.updateClaim(
          claimId,
          { status: "REJECTED", decidedAt: at },
          { pendingOnly: true },
        );
        const siblings = await tx.listClaimsForPost(post.id);
        const hasApproved = siblings.some((sibling) => sibling.status === "APPROVED");
        const remaining = siblings.filter((sibling) => sibling.status === "PENDING").length;
        const nextStatus = hasApproved ? "CLAIM_PENDING" : postStatusAfterReject(remaining);
        const updated = await tx.updatePost(
          post.id,
          { status: nextStatus, updatedAt: at },
          { activeOnly: true },
        );
        return { claim: rejected, post: updated };
      });
    },

    /** The author closes the loop: RESOLVED after the handover, or CLOSED. */
    async setPostStatus(postId: string, next: "RESOLVED" | "CLOSED"): Promise<LostFoundPost> {
      const viewer = requireViewer(await currentViewer());
      const post = await repository.getPost(postId);
      if (!post || !canViewPost(post, viewer)) {
        throw new LostFoundError("NOT_FOUND", "This post is not available.");
      }
      if (!canSetPostStatus(post, viewer, next)) {
        throw new LostFoundError("FORBIDDEN", "Only the author can change this post.");
      }
      return repository.updatePost(
        postId,
        { status: next, updatedAt: now().toISOString() },
        { activeOnly: true },
      );
    },

    /**
     * Optional photo (LF-AC-02, LF-AC-03). The bytes are sniffed, stored outside
     * `public/` and only their URL is kept in the post row; replacing a photo
     * removes the previous file so the demo folder does not grow forever.
     */
    async attachImage(
      postId: string,
      upload: { name: string; declaredType: string; bytes: Uint8Array },
    ): Promise<LostFoundPost> {
      const viewer = requireViewer(await currentViewer());
      const post = await repository.getPost(postId);
      if (!post || !canViewPost(post, viewer)) {
        throw new LostFoundError("NOT_FOUND", "This post is not available.");
      }
      if (post.authorId !== viewer.id) {
        throw new LostFoundError("FORBIDDEN", "Only the author can add a photo.");
      }
      if (!canEditPost(post, viewer)) {
        throw new LostFoundError("FORBIDDEN", "This post can no longer be edited.");
      }
      if (!storage) throw new Error("No image storage configured.");

      const type = validateImageUpload({
        declaredType: upload.declaredType,
        size: upload.bytes.byteLength,
        bytes: upload.bytes,
      });
      const key = nextId();
      const url = await storage.put(key, upload.bytes, type);
      const image = { name: upload.name.slice(0, 120), type, size: upload.bytes.byteLength, url };

      let updated: LostFoundPost;
      try {
        updated = await repository.updatePost(
          postId,
          { image, updatedAt: now().toISOString() },
          { activeOnly: true },
        );
      } catch (error) {
        await storage.remove(key).catch(() => {});
        throw error;
      }

      const previous = post.image?.url?.split("/").pop();
      if (previous && previous !== key) {
        await storage.remove(previous).catch(() => {});
      }

      return updated;
    },

    /** Serves a stored photo only to signed-in viewers allowed to see its owning post. */
    async getImage(key: string): Promise<StoredImage> {
      const viewer = requireViewer(await currentViewer());
      if (!storage) throw new Error("No image storage configured.");
      if (!isValidImageKey(key)) {
        throw new LostFoundError("NOT_FOUND", "This photo is not available.");
      }

      const post = await repository.getPostByImageUrl(`/api/lost-found/images/${key}`);
      if (!post || !canViewPost(post, viewer)) {
        throw new LostFoundError("NOT_FOUND", "This photo is not available.");
      }

      const stored = await storage.read(key);
      if (!stored) {
        throw new LostFoundError("NOT_FOUND", "This photo is not available.");
      }
      return stored;
    },

    /** Narrow view for moderation: no claims, no description. */
    async getPostSummary(postId: string): Promise<PostSummary | null> {
      const post = await repository.getPost(postId);
      if (!post || post.status === "HIDDEN") return null;
      return {
        id: post.id,
        title: post.title,
        kind: post.kind,
        status: post.status,
        authorId: post.authorId,
      };
    },

    /** Only the admin service calls this, after it has checked the actor. */
    async hidePostAsModerator(postId: string): Promise<LostFoundPost> {
      const post = await repository.getPost(postId);
      if (!post) throw new LostFoundError("NOT_FOUND", "This post does not exist.");
      if (post.status === "HIDDEN") return post;
      return repository.updatePost(postId, { status: "HIDDEN", updatedAt: now().toISOString() });
    },
  };
}

export type LostFoundService = ReturnType<typeof createLostFoundService>;
