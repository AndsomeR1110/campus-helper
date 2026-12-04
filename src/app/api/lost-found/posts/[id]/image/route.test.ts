// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LostFoundError } from "@/features/lost-found";

const viewerMock = vi.hoisted(() => vi.fn());
const attachImageMock = vi.hoisted(() => vi.fn());

vi.mock("@/features/lost-found/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/lost-found/server")>();
  return {
    ...actual,
    getCurrentViewer: viewerMock,
    getLostFoundRuntime: () => ({
      service: { attachImage: attachImageMock },
    }),
  };
});

import { POST } from "./route";

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe("POST /api/lost-found/posts/[id]/image", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    viewerMock.mockResolvedValue({ id: "u-1001", role: "STUDENT", name: "Wei Chen" });
  });

  it("rejects unauthenticated requests with 401 before parsing formData", async () => {
    viewerMock.mockResolvedValueOnce(null);
    const formDataSpy = vi.fn();
    const fakeRequest = { formData: formDataSpy } as unknown as Request;

    const response = await POST(fakeRequest, { params: Promise.resolve({ id: "post-01" }) });
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHENTICATED");
    expect(formDataSpy).not.toHaveBeenCalled();
    expect(attachImageMock).not.toHaveBeenCalled();
  });

  it("maps LostFoundError domain errors to their real 4xx status codes instead of 500 (LF-AC-03)", async () => {
    const cases = [
      { error: new LostFoundError("VALIDATION_ERROR", "Only PNG, JPEG or WebP."), status: 400 },
      { error: new LostFoundError("FORBIDDEN", "Only the author can add a photo."), status: 403 },
      { error: new LostFoundError("NOT_FOUND", "This post is not available."), status: 404 },
    ];

    for (const { error, status } of cases) {
      attachImageMock.mockRejectedValueOnce(error);
      const form = new FormData();
      form.append("photo", new File([PNG_HEADER], "photo.png", { type: "image/png" }));
      const request = new Request("http://localhost/api/lost-found/posts/post-01/image", {
        method: "POST",
        body: form,
      });

      const response = await POST(request, { params: Promise.resolve({ id: "post-01" }) });
      expect(response.status).toBe(status);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe(error.code);
    }
  });

  it("returns 200 with updated post on valid upload", async () => {
    attachImageMock.mockResolvedValueOnce({
      id: "post-01",
      image: { url: "/api/lost-found/images/abc12345" },
    });
    const form = new FormData();
    form.append("photo", new File([PNG_HEADER], "bottle.png", { type: "image/png" }));
    const request = new Request("http://localhost/api/lost-found/posts/post-01/image", {
      method: "POST",
      body: form,
    });

    const response = await POST(request, { params: Promise.resolve({ id: "post-01" }) });
    expect(response.status).toBe(200);
    expect(attachImageMock).toHaveBeenCalledWith(
      "post-01",
      expect.objectContaining({ name: "bottle.png", declaredType: "image/png" }),
    );
  });
});
