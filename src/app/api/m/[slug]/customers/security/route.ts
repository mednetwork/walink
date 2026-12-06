import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  buildBillingLockedResponse,
  isMerchantBillingLocked,
} from "@/lib/billing";
import { getStoreSessionFromCookies } from "@/lib/auth";

export async function PATCH(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const session = await getStoreSessionFromCookies(req.cookies, slug);
    if (!session) {
      return NextResponse.json(
        { error: "غير مصرح بالوصول، يرجى تسجيل الدخول أولاً" },
        { status: 401 }
      );
    }
    const body = await req.json();
    const { customerId, action } = body;

    if (!customerId || typeof customerId !== "string") {
      return NextResponse.json(
        { error: "معرف الزبون مطلوب" },
        { status: 400 }
      );
    }

    const merchant = await prisma.merchant.findUnique({
      where: { slug },
      select: { id: true, name: true },
    });

    if (!merchant) {
      return NextResponse.json(
        { error: "المتجر غير موجود" },
        { status: 404 }
      );
    }

    if (await isMerchantBillingLocked(merchant.id)) {
      return buildBillingLockedResponse(slug);
    }

    const customer = await prisma.customer.findFirst({
      where: {
        id: customerId,
        merchantId: merchant.id,
      },
      select: { id: true },
    });

    if (!customer) {
      return NextResponse.json(
        { error: "الزبون غير موجود في هذا المتجر" },
        { status: 404 }
      );
    }

    if (action === "UNLOCK_ACCOUNT") {
      const updated = await prisma.customer.update({
        where: { id: customer.id },
        data: {
          failedPinAttempts: 0,
          pinLockedUntil: null,
        },
        select: {
          id: true,
          failedPinAttempts: true,
          pinLockedUntil: true,
        },
      });

      return NextResponse.json({
        ok: true,
        customer: updated,
        message: "تم فك قفل الحساب بنجاح، ويمكن للزبون الآن استرجاع بطاقته.",
      });
    }

    return NextResponse.json(
      { error: "إجراء غير صالح" },
      { status: 400 }
    );
  } catch (error) {
    console.error("Error managing customer security:", error);
    return NextResponse.json(
      { error: "حدث خطأ في الخادم أثناء تحديث أمان الحساب" },
      { status: 500 }
    );
  }
}
