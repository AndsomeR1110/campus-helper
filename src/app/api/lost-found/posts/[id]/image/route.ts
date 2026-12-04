import { MAX_IMAGE_BYTES } from "@/features/lost-found";
import {
  getCurrentViewer,
  getLostFoundRuntime,
  lostFoundErrorResponse,
} from "@/features/lost-found/server";
import { ApiError, ok } from "@/lib/api";

type Params = { params: Promise<{ id: string }> };

/**
 * LF-AC-03. Authenticates before buffering the upload, sniffs the bytes in the
 * service, and stores the file outside `public/`.
 */
export async function POST(request: Request, { params }: Params) {
  try {
    const viewer = await getCurrentViewer();
    if (!viewer) {
      throw new ApiError("UNAUTHENTICATED", "Sign in to continue.");
    }

    const { id } = await params;
    const form = await request.formData();
    const photo = form.get("photo");
    if (!(photo instanceof File)) {
      throw new ApiError("VALIDATION_ERROR", "Choose a photo first.");
    }
    if (photo.size > MAX_IMAGE_BYTES) {
      throw new ApiError("VALIDATION_ERROR", "Photos must be 5 MB or smaller.");
    }

    const bytes = new Uint8Array(await photo.arrayBuffer());
    const { service } = getLostFoundRuntime();
    return ok(await service.attachImage(id, { name: photo.name, declaredType: photo.type, bytes }));
  } catch (error) {
    return lostFoundErrorResponse(error);
  }
}
