// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";

const authMock = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));
const pushServerMock = vi.hoisted(() => ({
  saveSubscription: vi.fn(),
  deleteSubscription: vi.fn(),
  readVapidKeys: vi.fn(),
}));

vi.mock("@/features/courses/server", () => authMock);
vi.mock("@/features/notifications/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/notifications/server")>();
  return {
    ...actual,
    saveSubscription: pushServerMock.saveSubscription,
    deleteSubscription: pushServerMock.deleteSubscription,
    readVapidKeys: pushServerMock.readVapidKeys,
  };
});

import { DELETE, POST } from "./route";

describe("/api/push/subscribe", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.getCurrentUser.mockResolvedValue({ id: "user-1", role: "STUDENT" });
  });

  it("rejects internal or non-HTTPS endpoints on POST with 400 VALIDATION_ERROR", async () => {
    const request = new Request("http://localhost/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: "http://169.254.169.254/latest/meta-data/",
        p256dh: "key",
        auth: "secret",
      }),
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(pushServerMock.saveSubscription).not.toHaveBeenCalled();
  });

  it("accepts a valid public HTTPS push endpoint on POST", async () => {
    pushServerMock.saveSubscription.mockResolvedValueOnce(undefined);
    const endpoint = "https://fcm.googleapis.com/fcm/send/token-abc";
    const request = new Request("http://localhost/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint, p256dh: "key", auth: "secret" }),
    });

    const response = await POST(request);
    expect(response.status).toBe(201);
    expect(pushServerMock.saveSubscription).toHaveBeenCalledWith("user-1", {
      endpoint,
      p256dh: "key",
      auth: "secret",
    });
  });

  it("propagates 409 CONFLICT when another user already owns the endpoint", async () => {
    pushServerMock.saveSubscription.mockRejectedValueOnce(
      new ApiError("CONFLICT", "This push subscription is already registered to another account."),
    );
    const request = new Request("http://localhost/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: "https://fcm.googleapis.com/fcm/send/shared",
        p256dh: "key",
        auth: "secret",
      }),
    });

    const response = await POST(request);
    expect(response.status).toBe(409);
  });

  it("rejects invalid endpoints on DELETE", async () => {
    const request = new Request("http://localhost/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: "http://localhost:3000/internal" }),
    });

    const response = await DELETE(request);
    expect(response.status).toBe(400);
    expect(pushServerMock.deleteSubscription).not.toHaveBeenCalled();
  });
});
