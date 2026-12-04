/*
 * CAMPUS HELPER service worker (FR-PWA-02, FR-PWA-04).
 * Owner: Member 1. Web Push handlers are added by Member 4 (feat/notification-service).
 *
 * Caching rules (docs/frontend-architecture.md §8):
 *   - /_next/static/*, /icons/*, fonts: cache-first. These are content-hashed or
 *     versioned, never personal.
 *   - Page navigations: network only. Pages may contain personal data, so they
 *     are never cached. If the network fails, /offline.html is shown instead.
 *   - /api/* and everything else: not intercepted, always the network.
 */

const VERSION = "v2";
const STATIC_CACHE = `campus-helper-static-${VERSION}`;
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll([OFFLINE_URL]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("campus-helper-") && key !== STATIC_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** Content-hashed or versioned assets that are safe to serve from cache. */
function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(?:woff2?|ttf)$/.test(url.pathname)
  );
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function networkWithOfflineFallback(request) {
  try {
    return await fetch(request);
  } catch {
    const cache = await caches.open(STATIC_CACHE);
    return (await cache.match(OFFLINE_URL)) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith(networkWithOfflineFallback(request));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request));
  }
});

const DEFAULT_NOTIFICATION_HREF = "/notifications";

/** Restricts notification deep links to same-origin paths. */
function safeNotificationHref(rawHref) {
  if (typeof rawHref !== "string") return DEFAULT_NOTIFICATION_HREF;
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed.startsWith("//")) return DEFAULT_NOTIFICATION_HREF;

  try {
    const resolved = new URL(trimmed, self.location.origin);
    if (resolved.origin !== self.location.origin) {
      return DEFAULT_NOTIFICATION_HREF;
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return DEFAULT_NOTIFICATION_HREF;
  }
}

async function handlePush() {
  try {
    const response = await fetch("/api/notifications", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return;

    const payload = await response.json();
    const items = payload?.data?.items;
    if (!Array.isArray(items)) return;

    const unread = items.find((item) => item && !item.readAt);
    if (!unread || typeof unread.title !== "string") return;

    await self.registration.showNotification(unread.title, {
      body: typeof unread.body === "string" ? unread.body : "",
      tag: typeof unread.id === "string" ? unread.id : undefined,
      icon: "/icons/icon-192.png",
      data: { href: safeNotificationHref(unread.href) },
    });
  } catch {
    // Ignore transient network or auth failures during background push wakeup.
  }
}

self.addEventListener("push", (event) => {
  event.waitUntil(handlePush());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  const href = safeNotificationHref(event.notification?.data?.href);
  const targetUrl = new URL(href, self.location.origin).href;

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (windowClients) => {
        const sameOrigin = windowClients.filter((client) => {
          try {
            return new URL(client.url).origin === self.location.origin;
          } catch {
            return false;
          }
        });

        const exactMatch = sameOrigin.find((client) => client.url === targetUrl);
        const existing = exactMatch || sameOrigin[0];

        if (existing) {
          if ("navigate" in existing && existing.url !== targetUrl) {
            try {
              await existing.navigate(targetUrl);
            } catch {
              // Fall back to focusing the existing window if navigate is rejected.
            }
          }
          if ("focus" in existing) {
            return existing.focus();
          }
        }

        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});
