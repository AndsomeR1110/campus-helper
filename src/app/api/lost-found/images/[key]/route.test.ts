// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LostFoundPost, Viewer } from "@/features/lost-found";
import type { ImageStorage } from "@/features/lost-found/server";

const runtimeState = vi.hoisted(() => ({
  viewer: null as Viewer | null,
  posts: [] as LostFoundPost[],
  stored: new Map<string, { bytes: Uint8Array; type: string }>(),
}));

const storageMock: ImageStorage = {
  async put(key, bytes, type) {
    runtimeState.stored.set(key, { bytes, type });
    return `/api/lost-found/images/${key}`;
  },
  async read(key) {
    return runtimeState.stored.get(key) ?? null;
  },
  async remove(key) {
    runtimeState.stored.delete(key);
  },
};

vi.mock("@/features/lost-found/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/lost-found/server")>();
  return {
    ...actual,
    getLostFoundRuntime: () => {
      const repository = actual.createMemoryRepository({ posts: runtimeState.posts });
      const service = actual.createLostFoundService({
        repository,
        currentViewer: async () => runtimeState.viewer,
        now: () => new Date("2026-11-04T08:00:00.000Z"),
        nextId: () => "img_key_12345678",
        storage: storageMock,
      });
      return { service, repository, storage: storageMock, demo: true };
    },
  };
});

import { GET } from "./route";

const AUTHOR: Viewer = { id: "u-author", role: "STUDENT", name: "Wei Chen" };
const OTHER: Viewer = { id: "u-other", role: "STUDENT", name: "Mei Lin" };
const ADMIN: Viewer = { id: "u-admin", role: "ADMIN", name: "Duty Officer" };
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePost(overrides: Partial<LostFoundPost>): LostFoundPost {
  return {
    id: "post-1",
    authorId: AUTHOR.id,
    authorName: AUTHOR.name,
    kind: "LOST",
    category: "ELECTRONICS",
    title: "Test post",
    description: "Description for photo authorization tests.",
    location: "Library",
    occurredAt: "2026-11-03T08:00:00.000Z",
    status: "OPEN",
    image: {
      name: "item.png",
      type: "image/png",
      size: PNG_BYTES.byteLength,
      url: "/api/lost-found/images/photo_key_0001",
    },
    createdAt: "2026-11-03T08:00:00.000Z",
    updatedAt: "2026-11-03T08:00:00.000Z",
    ...overrides,
  };
}

describe("GET /api/lost-found/images/[key]", () => {
  beforeEach(() => {
    runtimeState.viewer = null;
    runtimeState.stored.clear();
    runtimeState.stored.set("photo_key_0001", { bytes: PNG_BYTES, type: "image/png" });
    runtimeState.posts = [makePost({})];
  });

  it("rejects unauthenticated requests with 401", async () => {
    const response = await GET(
      new Request("http://localhost/api/lost-found/images/photo_key_0001"),
      {
        params: Promise.resolve({ key: "photo_key_0001" }),
      },
    );
    expect(response.status).toBe(401);
  });

  it("serves public post photos to signed-in viewers with sandbox CSP and no-store cache headers", async () => {
    runtimeState.viewer = OTHER;
    const response = await GET(
      new Request("http://localhost/api/lost-found/images/photo_key_0001"),
      {
        params: Promise.resolve({ key: "photo_key_0001" }),
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Content-Security-Policy")).toBe("sandbox");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("hides photos of HIDDEN posts from non-authors while allowing author and admin (LF-AC-09)", async () => {
    runtimeState.posts = [makePost({ status: "HIDDEN" })];

    runtimeState.viewer = OTHER;
    const denied = await GET(new Request("http://localhost/api/lost-found/images/photo_key_0001"), {
      params: Promise.resolve({ key: "photo_key_0001" }),
    });
    expect(denied.status).toBe(404);

    runtimeState.viewer = AUTHOR;
    const authorRes = await GET(
      new Request("http://localhost/api/lost-found/images/photo_key_0001"),
      {
        params: Promise.resolve({ key: "photo_key_0001" }),
      },
    );
    expect(authorRes.status).toBe(200);

    runtimeState.viewer = ADMIN;
    const adminRes = await GET(
      new Request("http://localhost/api/lost-found/images/photo_key_0001"),
      {
        params: Promise.resolve({ key: "photo_key_0001" }),
      },
    );
    expect(adminRes.status).toBe(200);
  });

  it("blocks photos of ended LOST posts from other students", async () => {
    runtimeState.posts = [makePost({ kind: "LOST", status: "RESOLVED" })];

    runtimeState.viewer = OTHER;
    const denied = await GET(new Request("http://localhost/api/lost-found/images/photo_key_0001"), {
      params: Promise.resolve({ key: "photo_key_0001" }),
    });
    expect(denied.status).toBe(404);
  });
});
