import { getLocale, getTranslations } from "@/lib/i18n/server";
import { Check, Clock, Lock, MapPin, Tag, UserRound, type LucideIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";

import { PageContainer, TopBar } from "@/components/layout";
import {
  EmptyState,
  LocationText,
  Skeleton,
  StatusBadge,
  TypeIcon,
  TypeTag,
  buttonStyles,
  cardStyles,
  typeColorClasses,
} from "@/components/ui";
import { ReportDialog } from "@/features/admin";
import {
  CATEGORY_LABELS,
  ClaimPanel,
  LostFoundError,
  PostOwnerActions,
  PossibleMatches,
  canSubmitClaim,
  formatDisplayName,
  type LostFoundPost,
} from "@/features/lost-found";
import {
  canFindMatches,
  getCurrentViewer,
  getLostFoundRuntime,
  readMatchConfig,
} from "@/features/lost-found/server";
import { formatDate, formatTime } from "@/lib/time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Post" };

type Params = Promise<{ id: string }>;

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-hidden>
      <Skeleton className="h-64 w-full rounded-lg" />
      <Skeleton className="h-28 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/**
 * A hidden post answers the same way a missing one does, so a reporter cannot
 * learn whether the author really took it down.
 */
async function Unavailable() {
  const t = await getTranslations();
  return (
    <EmptyState
      className="rounded-lg border border-border bg-surface"
      icon={Lock}
      title={t("This post is not available")}
      description={t("It may have been removed, hidden after a report, or the link may be wrong.")}
      action={
        <Link href="/lost-found" className={buttonStyles({ size: "sm" })}>
          {t("Back to Lost & Found")}
        </Link>
      }
    />
  );
}

async function PostDetailBody({ params }: { params: Params }) {
  const t = await getTranslations();
  const locale = await getLocale();
  await connection();
  const { id } = await params;
  const { service } = getLostFoundRuntime();
  const viewer = await getCurrentViewer();

  let detail;
  try {
    detail = await service.getPost(id);
  } catch (error) {
    if (error instanceof LostFoundError && error.code === "NOT_FOUND") {
      return <Unavailable />;
    }
    throw error;
  }

  const { post, claims } = detail;
  const isAuthor = viewer?.id === post.authorId;
  const occurred = new Date(post.occurredAt);

  const tag = post.kind === "LOST" ? "lost" : "found";

  return (
    <article className="flex flex-col gap-5">
      <header className={cardStyles({ variant: "widget", className: "flex flex-col gap-4" })}>
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className={cn(
              "flex size-14 shrink-0 items-center justify-center rounded-md",
              typeColorClasses(tag),
            )}
          >
            <TypeIcon type={tag} className="size-7" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <TypeTag type={tag} />
              <StatusBadge kind="post" status={post.status} />
            </div>
            <h2 className="text-title-lg break-words">{post.title}</h2>
          </div>
        </div>

        <PostProgress status={post.status} kind={post.kind} />

        <dl className="flex flex-col divide-y divide-liquid-edge rounded-md bg-surface-translucent px-4">
          <InfoRow icon={MapPin} label={t("Where")}>
            <LocationText
              location={post.location}
              fallbackIcon={false}
              wrap
              className="justify-end text-right"
            />
          </InfoRow>
          <InfoRow icon={Clock} label={t("When")}>
            <span className="tabular-nums">
              {formatDate(occurred, locale)} · {formatTime(occurred)}
            </span>
          </InfoRow>
          <InfoRow icon={Tag} label={t("Category")}>
            {t(CATEGORY_LABELS[post.category])}
          </InfoRow>
          <InfoRow icon={UserRound} label={t("Posted by")}>
            {isAuthor ? t("You") : formatDisplayName(post.authorName)}
          </InfoRow>
        </dl>
      </header>

      <section aria-labelledby="post-description" className="flex flex-col gap-2">
        <h3 id="post-description" className="text-caption tracking-wide text-text-muted uppercase">
          {t("Description")}
        </h3>
        <div className={cardStyles({ className: "flex flex-col gap-4" })}>
          <p className="text-body whitespace-pre-line">{post.description}</p>
          {post.image?.url ? (
            // The route answers with the stored bytes; no public/ folder involved.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={post.image.url}
              alt={t("Photo attached to {title}", { title: post.title })}
              className="w-full rounded-md border border-border object-cover shadow-card"
            />
          ) : null}
        </div>
      </section>

      {canFindMatches(post, viewer) && readMatchConfig() && (
        <PossibleMatches key={post.id} postId={post.id} />
      )}

      <ClaimPanel
        post={post}
        claims={claims}
        isAuthor={isAuthor}
        canClaim={canSubmitClaim(post, viewer)}
      />

      {isAuthor ? (
        <PostOwnerActions postId={post.id} status={post.status} />
      ) : post.status !== "HIDDEN" ? (
        <div className="flex justify-center">
          <ReportDialog postId={post.id} />
        </div>
      ) : null}
    </article>
  );
}

function InfoRow({
  icon: Icon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 py-3">
      <dt className="flex shrink-0 items-center gap-2 text-body-sm text-text-muted">
        <Icon className="size-4" aria-hidden />
        {label}
      </dt>
      <dd className="ml-auto min-w-0 text-right text-body-sm">{children}</dd>
    </div>
  );
}

const STEPS = ["OPEN", "CLAIM_PENDING", "RESOLVED"] as const;

/** Where the post is in its life: Posted → Claim pending → Back with owner (PRD 7.4). */
async function PostProgress({
  status,
  kind,
}: {
  status: LostFoundPost["status"];
  kind: LostFoundPost["kind"];
}) {
  const t = await getTranslations();
  if (status === "CLOSED" || status === "HIDDEN") {
    return (
      <p className="flex items-center gap-2 rounded-md bg-neutral-subtle px-3 py-2 text-body-sm text-neutral">
        <Lock className="size-4 shrink-0" aria-hidden />
        {status === "CLOSED"
          ? t("The author closed this post. It no longer takes claims.")
          : t("This post is hidden after a report.")}
      </p>
    );
  }
  const current = STEPS.indexOf(status);
  const labels = [
    t("Posted"),
    t("Claim pending"),
    kind === "LOST" ? t("Found its owner") : t("Returned"),
  ];
  return (
    <ol className="flex items-center gap-1" aria-label={t("Progress")}>
      {labels.map((label, index) => {
        const done = index <= current;
        return (
          <li
            key={label}
            aria-current={index === current ? "step" : undefined}
            className="flex flex-1 flex-col gap-1.5"
          >
            <span
              aria-hidden
              className={cn(
                "h-1.5 rounded-full transition-colors",
                done ? (index === 2 ? "bg-success" : "bg-primary") : "bg-border",
              )}
            />
            <span
              className={cn(
                "flex items-center gap-1 text-caption",
                index === current ? "font-semibold text-text" : "text-text-muted",
              )}
            >
              {done && index < current ? <Check className="size-3" aria-hidden /> : null}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** PG-16. */
export default async function PostDetailPage({ params }: { params: Params }) {
  const t = await getTranslations();
  return (
    <>
      <TopBar title={t("Post")} backHref="/lost-found" />
      <PageContainer width="content" className="py-4">
        <Suspense fallback={<DetailSkeleton />}>
          <PostDetailBody params={params} />
        </Suspense>
      </PageContainer>
    </>
  );
}
