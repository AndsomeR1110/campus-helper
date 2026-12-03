import { createHash, timingSafeEqual } from "node:crypto";
import { ApiError, ok, toErrorResponse } from "@/lib/api";
import { runReminderScan } from "@/features/notifications/server";

function bearerMatches(authorization: string | null, secret: string): boolean {
  if (!authorization) {
    return false;
  }

  const actual = createHash("sha256").update(authorization, "utf8").digest();
  const expected = createHash("sha256").update(`Bearer ${secret}`, "utf8").digest();
  return timingSafeEqual(actual, expected);
}

/**
 * POST /api/notifications/scan — the scheduled reminder job (CR-AC-05).
 *
 * Call it from a cron (GitHub Actions, Vercel Cron…) every few minutes with
 * `Authorization: Bearer <CRON_SECRET>`. In production, `CRON_SECRET` is
 * mandatory and missing credentials fail closed; in non-production, an unset
 * variable keeps local development convenient.
 */
export async function POST(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim() ?? "";

    if (!secret) {
      if (process.env.NODE_ENV === "production") {
        throw new ApiError("FORBIDDEN", "Cron endpoint is not configured.");
      }
    } else if (!bearerMatches(request.headers.get("authorization"), secret)) {
      throw new ApiError("FORBIDDEN", "Invalid cron credentials.");
    }

    // Reading the clock is fine here: a route handler always runs per request.
    return ok(await runReminderScan(new Date()));
  } catch (error) {
    return toErrorResponse(error);
  }
}
