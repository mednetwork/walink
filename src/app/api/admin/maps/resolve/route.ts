import { NextRequest, NextResponse } from "next/server";
import { requireAdminAccess } from "@/lib/admin-users";
import { resolveGoogleMapsInput } from "@/lib/google-maps-resolver";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminAccess(req, "merchants:manage");
    if (auth.response) return auth.response;

    const body = (await req.json().catch(() => ({}))) as {
      url?: string;
      placeId?: string;
    };

    const result = await resolveGoogleMapsInput({
      url: body.url,
      placeId: body.placeId,
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          error: result.error,
          ...(result.placeId !== undefined ? { placeId: result.placeId } : {}),
        },
        { status: result.status }
      );
    }

    return NextResponse.json({
      lat: result.lat,
      lng: result.lng,
      placeId: result.placeId,
      ...(result.resolvedUrl ? { resolvedUrl: result.resolvedUrl } : {}),
      ...(result.needsApiKey !== undefined
        ? { needsApiKey: result.needsApiKey }
        : {}),
      ...(result.message ? { message: result.message } : {}),
    });
  } catch (error: unknown) {
    console.error("[AdminMapsResolve] POST error:", error);
    return NextResponse.json(
      { error: "حدث خطأ أثناء معالجة رابط خرائط Google." },
      { status: 500 }
    );
  }
}
