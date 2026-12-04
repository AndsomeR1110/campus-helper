// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));
const syncMock = vi.hoisted(() => ({
  readSchoolSync: vi.fn(),
  saveSchoolSync: vi.fn(),
}));

vi.mock("@/features/courses/server", () => authMock);
vi.mock("@/features/school-timetable/server", () => syncMock);

import { POST } from "./route";

const PAYLOAD = JSON.stringify({
  snapshot: { courses: [] },
  expectedVersion: 0,
  expectedActor: "student-1",
});

describe("POST /api/courses/school-sync origin verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMock.getCurrentUser.mockResolvedValue({ id: "student-1", role: "STUDENT" });
    syncMock.saveSchoolSync.mockResolvedValue({ version: 1 });
  });

  it("allows HTTPS public Origin behind an HTTP reverse proxy when Host matches", async () => {
    const request = new Request("http://127.0.0.1:3000/api/courses/school-sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "campus.example.edu",
        Origin: "https://campus.example.edu",
      },
      body: PAYLOAD,
    });

    const response = await POST(request);
    expect(response.status).toBe(200);
    expect(syncMock.saveSchoolSync).toHaveBeenCalledTimes(1);
  });

  it("rejects mismatched cross-origin requests with 403 FORBIDDEN", async () => {
    const request = new Request("http://127.0.0.1:3000/api/courses/school-sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "campus.example.edu",
        Origin: "https://evil.example.com",
      },
      body: PAYLOAD,
    });

    const response = await POST(request);
    expect(response.status).toBe(403);
    expect(syncMock.saveSchoolSync).not.toHaveBeenCalled();
  });

  it("rejects malformed or non-HTTP(S) Origin headers with 403 FORBIDDEN", async () => {
    for (const origin of ["null", "not-a-url", "javascript://campus.example.edu/%0a"]) {
      const request = new Request("http://127.0.0.1:3000/api/courses/school-sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "campus.example.edu",
          Origin: origin,
        },
        body: PAYLOAD,
      });

      const response = await POST(request);
      expect(response.status, origin).toBe(403);
    }
    expect(syncMock.saveSchoolSync).not.toHaveBeenCalled();
  });
});
