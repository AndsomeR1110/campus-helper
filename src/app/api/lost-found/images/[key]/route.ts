import { getLostFoundRuntime, lostFoundErrorResponse } from "@/features/lost-found/server";

type Params = { params: Promise<{ key: string }> };

/** Serves one stored photo after checking viewer authentication and post visibility. */
export async function GET(_request: Request, { params }: Params) {
  try {
    const { key } = await params;
    const { service } = getLostFoundRuntime();
    const stored = await service.getImage(key);

    const { bytes } = stored;
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;

    return new Response(body, {
      headers: {
        "Content-Type": stored.type,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
      },
    });
  } catch (error) {
    return lostFoundErrorResponse(error);
  }
}
