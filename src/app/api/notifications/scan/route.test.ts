// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const runReminderScanMock = vi.hoisted(() => vi.fn());

vi.mock("@/features/notifications/server", () => ({
  runReminderScan: runReminderScanMock,
}));

import { POST } from "./route";

describe("POST /api/notifications/scan", () => {
  const originalCronSecret = process.env.CRON_SECRET;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.clearAllMocks();
    runReminderScanMock.mockResolvedValue({ scanned: 2, created: 1 });
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
    vi.stubEnv("NODE_ENV", originalNodeEnv ?? "test");
  });

  it("fails closed in production when CRON_SECRET is missing or blank", async () => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.CRON_SECRET;

    const missing = await POST(
      new Request("https://campus.test/api/notifications/scan", { method: "POST" }),
    );
    expect(missing.status).toBe(403);
    expect(runReminderScanMock).not.toHaveBeenCalled();

    process.env.CRON_SECRET = "   ";
    const blank = await POST(
      new Request("https://campus.test/api/notifications/scan", { method: "POST" }),
    );
    expect(blank.status).toBe(403);
    expect(runReminderScanMock).not.toHaveBeenCalled();
  });

  it("rejects missing or wrong Bearer token when CRON_SECRET is configured", async () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.CRON_SECRET = "super-secret-cron-token";

    const unauthenticated = await POST(
      new Request("https://campus.test/api/notifications/scan", { method: "POST" }),
    );
    expect(unauthenticated.status).toBe(403);

    const wrong = await POST(
      new Request("https://campus.test/api/notifications/scan", {
        method: "POST",
        headers: { authorization: "Bearer wrong-token" },
      }),
    );
    expect(wrong.status).toBe(403);
    expect(runReminderScanMock).not.toHaveBeenCalled();
  });

  it("allows requests with the matching Bearer token", async () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.CRON_SECRET = "super-secret-cron-token";

    const response = await POST(
      new Request("https://campus.test/api/notifications/scan", {
        method: "POST",
        headers: { authorization: "Bearer super-secret-cron-token" },
      }),
    );
    expect(response.status).toBe(200);
    expect(runReminderScanMock).toHaveBeenCalledTimes(1);
  });

  it("remains open in non-production when CRON_SECRET is unset", async () => {
    vi.stubEnv("NODE_ENV", "development");
    delete process.env.CRON_SECRET;

    const response = await POST(
      new Request("http://localhost:3000/api/notifications/scan", { method: "POST" }),
    );
    expect(response.status).toBe(200);
    expect(runReminderScanMock).toHaveBeenCalledTimes(1);
  });
});
