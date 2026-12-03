// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Loads public/sw.js into a sandbox with fake `self` / `caches` / `fetch`,
 * then drives its fetch handler. Checks the caching rules from
 * docs/frontend-architecture.md §8 (FR-PWA-02, FR-PWA-04).
 */
const ORIGIN = "https://campus-helper.test";
const source = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");

type Listener = (event: unknown) => void;

function loadServiceWorker({
  network,
  notificationsResponse,
  clients = [],
}: {
  network: "up" | "down";
  notificationsResponse?: () => Response;
  clients?: Array<{
    url: string;
    focus: ReturnType<typeof vi.fn>;
    navigate?: ReturnType<typeof vi.fn>;
  }>;
}) {
  const listeners: Record<string, Listener> = {};
  const store = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (request: Request | string) =>
      store.get(typeof request === "string" ? request : new URL(request.url).pathname)?.clone(),
    ),
    put: vi.fn(async (request: Request, response: Response) => {
      store.set(new URL(request.url).pathname, response);
    }),
    addAll: vi.fn(async (urls: string[]) => {
      for (const url of urls) store.set(url, new Response(`cached ${url}`));
    }),
  };
  const fetchMock = vi.fn(async (request: Request | string) => {
    if (network === "down") throw new TypeError("Failed to fetch");
    const url = new URL(typeof request === "string" ? request : request.url, ORIGIN);
    if (url.pathname === "/api/notifications" && notificationsResponse) {
      return notificationsResponse();
    }
    return new Response(`network ${url.pathname}`);
  });
  const showNotification = vi.fn(async () => undefined);
  const openWindow = vi.fn(async () => undefined);
  const matchAll = vi.fn(async () => clients);

  runInNewContext(source, {
    self: {
      location: new URL(ORIGIN),
      addEventListener: (type: string, listener: Listener) => (listeners[type] = listener),
      skipWaiting: vi.fn(),
      registration: { showNotification },
      clients: { claim: vi.fn(), matchAll, openWindow },
    },
    caches: { open: vi.fn(async () => cache), keys: vi.fn(async () => []), delete: vi.fn() },
    fetch: fetchMock,
    URL,
    Response,
    Promise,
  });

  async function dispatch(path: string, init: { mode?: RequestMode; method?: string } = {}) {
    const request = new Request(new URL(path, ORIGIN), { method: init.method ?? "GET" });
    // Request.mode is read-only and jsdom/undici never set "navigate"; fake it.
    Object.defineProperty(request, "mode", { value: init.mode ?? "cors" });
    let responded: Promise<Response> | undefined;
    listeners.fetch({ request, respondWith: (p: Promise<Response>) => (responded = p) });
    return responded ? await (await responded).text() : undefined;
  }

  async function install() {
    let done: Promise<unknown> | undefined;
    listeners.install({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }

  async function push() {
    let done: Promise<unknown> | undefined;
    listeners.push({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  }

  async function clickNotification(data?: { href?: string }) {
    const close = vi.fn();
    let done: Promise<unknown> | undefined;
    listeners.notificationclick({
      notification: { close, data },
      waitUntil: (p: Promise<unknown>) => (done = p),
    });
    await done;
    return { close };
  }

  return {
    dispatch,
    install,
    push,
    clickNotification,
    cache,
    fetchMock,
    showNotification,
    openWindow,
    matchAll,
  };
}

describe("service worker", () => {
  let sw: ReturnType<typeof loadServiceWorker>;

  describe("online", () => {
    beforeEach(async () => {
      sw = loadServiceWorker({ network: "up" });
      await sw.install();
    });

    it("precaches the offline page on install", () => {
      expect(sw.cache.addAll).toHaveBeenCalledWith(["/offline.html"]);
    });

    it("never intercepts API requests (FR-PWA-04)", async () => {
      expect(await sw.dispatch("/api/space-bookings")).toBeUndefined();
      expect(sw.cache.put).not.toHaveBeenCalled();
    });

    it("never intercepts non-GET requests", async () => {
      expect(await sw.dispatch("/lost-found/new", { method: "POST" })).toBeUndefined();
    });

    it("loads pages from the network and does not cache them (FR-PWA-04)", async () => {
      expect(await sw.dispatch("/bookings", { mode: "navigate" })).toBe("network /bookings");
      expect(sw.cache.put).not.toHaveBeenCalled();
    });

    it("caches hashed static assets after the first request", async () => {
      expect(await sw.dispatch("/_next/static/chunks/app.js")).toBe(
        "network /_next/static/chunks/app.js",
      );
      expect(sw.cache.put).toHaveBeenCalledTimes(1);
      expect(await sw.dispatch("/_next/static/chunks/app.js")).toBe(
        "network /_next/static/chunks/app.js",
      );
      expect(sw.fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("offline", () => {
    beforeEach(async () => {
      sw = loadServiceWorker({ network: "down" });
      await sw.install();
    });

    it("shows the offline page instead of a blank screen (PWA-AC-03)", async () => {
      expect(await sw.dispatch("/home", { mode: "navigate" })).toBe("cached /offline.html");
    });

    it("leaves API requests to fail, so the UI never shows a fake success (PWA-AC-04)", async () => {
      expect(await sw.dispatch("/api/space-bookings", { method: "POST" })).toBeUndefined();
    });
  });

  describe("push notifications", () => {
    it("fetches /api/notifications without caching and shows the latest unread notification", async () => {
      const worker = loadServiceWorker({
        network: "up",
        notificationsResponse: () =>
          Response.json({
            data: {
              unread: 1,
              items: [
                {
                  id: "n-read",
                  title: "Old alert",
                  body: "Already read",
                  href: "/schedule?week=1",
                  readAt: "2026-11-01T00:00:00.000Z",
                },
                {
                  id: "n-unread",
                  title: "CS101 starts in 15 minutes",
                  body: "Database Systems in SB 201.",
                  href: "/schedule?week=3",
                  readAt: null,
                },
              ],
            },
          }),
      });

      await worker.push();

      expect(worker.fetchMock).toHaveBeenCalledWith("/api/notifications", {
        credentials: "same-origin",
        cache: "no-store",
      });
      expect(worker.cache.put).not.toHaveBeenCalled();
      expect(worker.showNotification).toHaveBeenCalledWith("CS101 starts in 15 minutes", {
        body: "Database Systems in SB 201.",
        tag: "n-unread",
        icon: "/icons/icon-192.png",
        data: { href: "/schedule?week=3" },
      });
    });

    it("does not display a notification when there are no unread items or fetch fails", async () => {
      const noUnread = loadServiceWorker({
        network: "up",
        notificationsResponse: () => Response.json({ data: { unread: 0, items: [] } }),
      });
      await noUnread.push();
      expect(noUnread.showNotification).not.toHaveBeenCalled();

      const unauth = loadServiceWorker({
        network: "up",
        notificationsResponse: () => new Response("Unauthorized", { status: 401 }),
      });
      await unauth.push();
      expect(unauth.showNotification).not.toHaveBeenCalled();
    });

    it("focuses and navigates an existing same-origin tab on notificationclick", async () => {
      const focus = vi.fn(async () => undefined);
      const navigate = vi.fn(async () => undefined);
      const worker = loadServiceWorker({
        network: "up",
        clients: [{ url: `${ORIGIN}/home`, focus, navigate }],
      });

      const { close } = await worker.clickNotification({ href: "/schedule?week=3" });

      expect(close).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/schedule?week=3`);
      expect(focus).toHaveBeenCalledTimes(1);
      expect(worker.openWindow).not.toHaveBeenCalled();
    });

    it("opens a new window and rejects cross-origin or unsafe hrefs on notificationclick", async () => {
      const worker = loadServiceWorker({ network: "up", clients: [] });

      await worker.clickNotification({ href: "https://evil.example/phish" });
      expect(worker.openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/notifications`);

      await worker.clickNotification({ href: "//evil.example/phish" });
      expect(worker.openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/notifications`);

      await worker.clickNotification({ href: "javascript:alert(1)" });
      expect(worker.openWindow).toHaveBeenLastCalledWith(`${ORIGIN}/notifications`);
    });
  });
});
