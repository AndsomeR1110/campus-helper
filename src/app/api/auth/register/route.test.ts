// @vitest-environment node
import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: {
    findUnique: vi.fn(),
    create: vi.fn(),
  },
}));

const sessionMock = vi.hoisted(() => ({
  setSessionCookie: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth/session", () => sessionMock);

import { POST } from "./route";

describe("POST /api/auth/register", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.user.findUnique.mockResolvedValue(null);
  });

  it("maps duplicate studentNo P2002 error to fields.studentNo", async () => {
    prismaMock.user.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.19.3",
        meta: { target: ["studentNo"] },
      }),
    );

    const request = new Request("http://localhost/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.1" },
      body: JSON.stringify({
        name: "Mia Chen",
        email: "mia2@student.example.edu",
        password: "Password123!",
        studentNo: "2270001",
      }),
    });

    const response = await POST(request);
    expect(response.status).toBe(409);
    const body = (await response.json()) as {
      error: { code: string; fields?: Record<string, string> };
    };
    expect(body.error.code).toBe("CONFLICT");
    expect(body.error.fields?.studentNo).toMatch(/student number/i);
    expect(sessionMock.setSessionCookie).not.toHaveBeenCalled();
  });
});
