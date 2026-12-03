import "server-only";

import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/db";
import {
  isExpiredSubscription,
  readVapidKeys,
  sendPush,
  validatePushEndpoint,
  type PushResult,
} from "../push";

export interface SubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

/**
 * Registers or refreshes one browser subscription for the signed-in user.
 * Refuses to reassign an existing endpoint owned by a different user.
 */
export async function saveSubscription(userId: string, input: SubscriptionInput): Promise<void> {
  const check = validatePushEndpoint(input.endpoint);
  if (!check.ok) {
    throw new ApiError("VALIDATION_ERROR", check.reason, { endpoint: check.reason });
  }

  const updated = await prisma.pushSubscription.updateMany({
    where: { endpoint: input.endpoint, userId },
    data: { p256dh: input.p256dh, auth: input.auth, lastSeenAt: new Date() },
  });
  if (updated.count > 0) {
    return;
  }

  try {
    await prisma.pushSubscription.create({
      data: { userId, endpoint: input.endpoint, p256dh: input.p256dh, auth: input.auth },
    });
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }

    const retried = await prisma.pushSubscription.updateMany({
      where: { endpoint: input.endpoint, userId },
      data: { p256dh: input.p256dh, auth: input.auth, lastSeenAt: new Date() },
    });
    if (retried.count > 0) {
      return;
    }

    throw new ApiError(
      "CONFLICT",
      "This push subscription is already registered to another account.",
    );
  }
}

/** Removes a subscription; scoped to the owner so one user cannot delete another's. */
export async function deleteSubscription(userId: string, endpoint: string): Promise<void> {
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

/**
 * Sends a payload-less push to every device of the given users and prunes the
 * subscriptions the push service reports as gone (404/410/403).
 */
export async function dispatchPush(userIds: string[], now: Date): Promise<PushResult[]> {
  const keys = readVapidKeys();
  if (!keys || userIds.length === 0) {
    return [];
  }

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId: { in: [...new Set(userIds)] } },
  });

  const results = await Promise.all(
    subscriptions.map((subscription) =>
      sendPush(
        { endpoint: subscription.endpoint, p256dh: subscription.p256dh, auth: subscription.auth },
        keys,
        now,
      ).catch(() => ({ endpoint: subscription.endpoint, ok: false, status: 0 })),
    ),
  );

  const expired = results.filter(isExpiredSubscription).map((result) => result.endpoint);
  if (expired.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { in: expired } } });
  }

  return results;
}
