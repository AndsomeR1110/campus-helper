// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
}));
const passwordMock = vi.hoisted(() => ({
  hashPassword: vi.fn(async () => "dummy-hash"),
  verifyPassword: vi.fn(async () => false),
}));
const sessionMock = vi.hoisted(() => ({
  setSessionCookie: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth/password", () => passwordMock);
vi.mock("@/lib/auth/session", () => sessionMock);

import { POST } from "./route";

describe("POST /api/auth/login per-IP rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue(null);
  });

  it("caps failed logins from a single IP across distinct emails (credential stuffing)", async () => {
    for (let i = 0; i < 30; i += 1) {
      const response = await POST(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "203.0.113.77",
          },
          body: JSON.stringify({ email: `user${i}@example.edu`, password: "wrong-password" }),
        }),
      );
      expect(response.status).toBe(401);
    }

    const blocked = await POST(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.77",
        },
        body: JSON.stringify({ email: "fresh-target@example.edu", password: "wrong-password" }),
      }),
    );

    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TOO_MANY_ATTEMPTS");
  });
});
