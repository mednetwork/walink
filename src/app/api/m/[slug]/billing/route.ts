import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getStoreSessionFromCookies } from "@/lib/auth";
import {
  buildBillingLockedResponse,
  buildMerchantBillingProfile,
  hasMerchantPushSubscription,
  isMerchantBillingLocked,
} from "@/lib/billing";
import { getPublicVapidKey } from "@/lib/web-push";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const session = await getStoreSessionFromCookies(req.cookies, slug);

    if (!session || session.role !== "OWNER" || session.slug !== slug) {
      return NextResponse.json(
        { error: "غير مصرح: الفواتير متاحة لصاحب المتجر فقط." },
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

    if (await isMerchantBillingLocked(merchant.id)) {
      return buildBillingLockedResponse(slug);
    }

    const [profile, pushEnabled, vapidPublicKey] = await Promise.all([
      buildMerchantBillingProfile(merchant.id),
      hasMerchantPushSubscription(merchant.id),
      getPublicVapidKey().catch(() => null),
    ]);

    if (!profile) {
      return NextResponse.json({ error: "المتجر غير موجود" }, { status: 404 });
    }

    return NextResponse.json({
      profile,
      pushEnabled,
      vapidPublicKey,
    });
  } catch (error: unknown) {
    console.error("[MerchantBilling] GET error:", error);
    const msg = error instanceof Error ? error.message : "تعذر جلب الفواتير";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
