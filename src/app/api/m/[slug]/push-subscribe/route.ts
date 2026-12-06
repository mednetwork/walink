import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getStoreSessionFromCookies } from "@/lib/auth";
import {
  buildBillingLockedResponse,
  isMerchantBillingLocked,
  upsertMerchantPushSubscription,
} from "@/lib/billing";
import { parseAndValidatePushSubscription } from "@/lib/web-push";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const session = await getStoreSessionFromCookies(req.cookies, slug);

    if (!session || session.role !== "OWNER" || session.slug !== slug) {
      return NextResponse.json(
        { error: "غير مصرح: إشعارات الفواتير متاحة لصاحب المتجر فقط." },
        { status: 403 }
      );
    }

    const merchant = await prisma.merchant.findUnique({
      where: { slug },
      select: { id: true, isActive: true },
    });

    if (!merchant || !merchant.isActive) {
      return NextResponse.json({ error: "المتجر غير متاح" }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      subscription?: unknown;
      locale?: unknown;
    };
    const locale: "ar" | "fr" | "es" =
      body.locale === "fr" || body.locale === "es" ? body.locale : "ar";

    if (await isMerchantBillingLocked(merchant.id)) {
      return buildBillingLockedResponse(slug, locale);
    }

    const validSub = parseAndValidatePushSubscription(body.subscription);
    if (!validSub) {
      return NextResponse.json(
        { error: "بيانات اشتراك الإشعارات غير صالحة" },
        { status: 400 }
      );
    }

    const devicesCount = await upsertMerchantPushSubscription(
      merchant.id,
      validSub,
      locale
    );

    return NextResponse.json({
      success: true,
      devicesCount,
    });
  } catch (error: unknown) {
    console.error("[MerchantPushSubscribe] POST error:", error);
    const msg =
      error instanceof Error ? error.message : "تعذر تفعيل إشعارات الفواتير";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
