// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidPushEndpoint, sendPush, validatePushEndpoint, type VapidKeys } from "./push";

function createTestVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pubJwk = publicKey.export({ format: "jwk" });
  const privJwk = privateKey.export({ format: "jwk" });
  const uncompressed = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x!, "base64url"),
    Buffer.from(pubJwk.y!, "base64url"),
  ]);

  return {
    publicKey: uncompressed.toString("base64url"),
    privateKey: privJwk.d!,
    subject: "mailto:test@campus-helper.test",
  };
}

describe("validatePushEndpoint", () => {
  it("accepts standard public HTTPS push service endpoints", () => {
    const validEndpoints = [
      "https://fcm.googleapis.com/fcm/send/abc123",
      "https://updates.push.services.mozilla.com/wpush/v2/token",
      "https://web.push.apple.com/Q1234567890",
      "https://wns2-bl2p.notify.windows.com:443/w/?token=xyz",
    ];

    for (const endpoint of validEndpoints) {
      expect(validatePushEndpoint(endpoint).ok, endpoint).toBe(true);
      expect(isValidPushEndpoint(endpoint), endpoint).toBe(true);
    }
  });

  it("rejects HTTP, credentials, non-443 ports, IP literals, and internal hosts (SSRF)", () => {
    const blockedEndpoints = [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com:8443/fcm/send/abc",
      "https://localhost/push",
      "https://sub.localhost/push",
      "https://127.0.0.1/push",
      "https://0x7f000001/push",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.1/internal",
      "https://172.16.0.1/internal",
      "https://192.168.1.10/internal",
      "https://[::1]/push",
      "https://[::ffff:127.0.0.1]/push",
      "https://postgres/push",
      "https://host.docker.internal/push",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://printer.local/push",
      "https://router.lan/push",
      "ftp://fcm.googleapis.com/push",
      `https://fcm.googleapis.com/${"a".repeat(2000)}`,
    ];

    for (const endpoint of blockedEndpoints) {
      expect(isValidPushEndpoint(endpoint), endpoint).toBe(false);
    }
  });
});

describe("sendPush", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refuses disallowed endpoints before invoking fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      sendPush(
        { endpoint: "http://169.254.169.254/latest/meta-data/", p256dh: "k", auth: "a" },
        createTestVapidKeys(),
        new Date("2026-11-03T01:00:00.000Z"),
      ),
    ).rejects.toThrow(/disallowed push endpoint/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends POST with redirect: 'error' and an abort timeout signal", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const endpoint = "https://fcm.googleapis.com/fcm/send/token-123";
    const result = await sendPush(
      { endpoint, p256dh: "key", auth: "secret" },
      createTestVapidKeys(),
      new Date("2026-11-03T01:00:00.000Z"),
    );

    expect(result).toEqual({ endpoint, ok: true, status: 201 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(endpoint);
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
