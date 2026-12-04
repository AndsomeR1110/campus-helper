// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const clearSessionCookieMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/session", () => ({
  clearSessionCookie: clearSessionCookieMock,
}));

import { GET } from "./route";

describe("GET /api/auth/logout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearSessionCookieMock.mockResolvedValue(undefined);
  });

  it("blocks cross-site or non-navigation CSRF logout requests without clearing the cookie", async () => {
    const imgCsrf = await GET(
      new Request("https://campus.test/api/auth/logout", {
        headers: { "sec-fetch-mode": "no-cors", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(imgCsrf.status).toBe(403);

    const crossSiteNav = await GET(
      new Request("https://campus.test/api/auth/logout", {
        headers: { "sec-fetch-mode": "navigate", "sec-fetch-site": "cross-site" },
      }),
    );
    expect(crossSiteNav.status).toBe(403);
    expect(clearSessionCookieMock).not.toHaveBeenCalled();
  });

  it("clears the cookie and redirects safely on same-origin navigation", async () => {
    const response = await GET(
      new Request("https://campus.test/api/auth/logout?next=/profile", {
        headers: { "sec-fetch-mode": "navigate", "sec-fetch-site": "same-origin" },
      }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://campus.test/profile");
    expect(clearSessionCookieMock).toHaveBeenCalledTimes(1);
  });
});
