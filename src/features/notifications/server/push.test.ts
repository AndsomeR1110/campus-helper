// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";

const prismaMock = vi.hoisted(() => ({
  pushSubscription: {
    updateMany: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));

import { saveSubscription } from "./push";

const VALID_INPUT = {
  endpoint: "https://fcm.googleapis.com/fcm/send/device-1",
  p256dh: "p256dh-key",
  auth: "auth-secret",
};

describe("saveSubscription", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects non-HTTPS or internal endpoints before touching the database", async () => {
    await expect(
      saveSubscription("user-1", { ...VALID_INPUT, endpoint: "http://127.0.0.1:8080/hook" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(prismaMock.pushSubscription.updateMany).not.toHaveBeenCalled();
    expect(prismaMock.pushSubscription.create).not.toHaveBeenCalled();
  });

  it("updates an existing subscription belonging to the same user", async () => {
    prismaMock.pushSubscription.updateMany.mockResolvedValueOnce({ count: 1 });

    await saveSubscription("user-1", VALID_INPUT);

    expect(prismaMock.pushSubscription.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { endpoint: VALID_INPUT.endpoint, userId: "user-1" },
      }),
    );
    expect(prismaMock.pushSubscription.create).not.toHaveBeenCalled();
  });

  it("creates a new subscription when the endpoint does not exist yet", async () => {
    prismaMock.pushSubscription.updateMany.mockResolvedValueOnce({ count: 0 });
    prismaMock.pushSubscription.create.mockResolvedValueOnce({ id: "sub-1" });

    await saveSubscription("user-1", VALID_INPUT);

    expect(prismaMock.pushSubscription.create).toHaveBeenCalledWith({
      data: { userId: "user-1", ...VALID_INPUT },
    });
  });

  it("blocks another user from hijacking an existing push subscription endpoint", async () => {
    prismaMock.pushSubscription.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prismaMock.pushSubscription.create.mockRejectedValueOnce({ code: "P2002" });

    await expect(saveSubscription("attacker-user", VALID_INPUT)).rejects.toBeInstanceOf(ApiError);
    prismaMock.pushSubscription.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    prismaMock.pushSubscription.create.mockRejectedValueOnce({ code: "P2002" });

    await expect(saveSubscription("attacker-user", VALID_INPUT)).rejects.toMatchObject({
      code: "CONFLICT",
      status: 409,
    });
  });
});
