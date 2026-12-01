import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  ensureCustomerIdentity,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import { isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";
import { getWalletUrl } from "@/lib/urls";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { code: string } }
) {
  try {
    const cleanCode = decodeURIComponent(params.code || "").trim().toUpperCase();
    if (!cleanCode || cleanCode.length < 4 || cleanCode.length > 24) {
      return NextResponse.json(
        { error: "رابط الدعوة غير صالح" },
        { status: 404 }
      );
    }

    const inviter = await prisma.customerIdentity.findUnique({
      where: { referralCode: cleanCode },
      select: { id: true, phone: true },
    });

    if (!inviter) {
      return NextResponse.json(
        { error: "رابط الدعوة غير موجود" },
        { status: 404 }
      );
    }

    const body = (await req.json()) as {
      name?: string;
      phone?: string;
      lang?: string;
    };

    const cleanName = typeof body.name === "string" ? body.name.trim() : "";
    const normalizedPhone = normalizeMoroccanPhone(String(body.phone || ""));
    const lang =
      body.lang === "fr" || body.lang === "es" || body.lang === "ar"
        ? body.lang
        : "ar";

    if (!cleanName || cleanName.length < 2) {
      return NextResponse.json(
        { error: "يرجى إدخال الاسم الكامل" },
        { status: 400 }
      );
    }

    if (!isValidMoroccanPhone(normalizedPhone)) {
      return NextResponse.json(
        { error: "يرجى إدخال رقم هاتف مغربي صحيح" },
        { status: 400 }
      );
    }

    if (normalizedPhone === inviter.phone) {
      return NextResponse.json(
        { error: "لا يمكنك التسجيل باستخدام رابط الدعوة الخاص بك" },
        { status: 400 }
      );
    }

    await ensureCustomerIdentity({
      phone: normalizedPhone,
      name: cleanName,
      referredByPhone: inviter.phone,
    });

    // Build cross-subdomain redirect URL strictly relative to request host or production wallet
    const hostHeader = req.headers.get("host");
    const isProdDomain =
      typeof hostHeader === "string" &&
      hostHeader.toLowerCase().includes("walink.ma");
    const redirectUrl = isProdDomain
      ? `https://wclient.walink.ma/wallet?lang=${lang}&welcome=1`
      : getWalletUrl(lang, { welcome: "1" });

    const res = NextResponse.json({
      success: true,
      redirectUrl,
    });

    await setCustomerSessionCookie(res, normalizedPhone, hostHeader);
    return res;
  } catch (error) {
    console.error("Universal invite POST error:", error);
    return NextResponse.json(
      { error: "تعذر تفعيل المحفظة حالياً، يرجى المحاولة مجدداً" },
      { status: 500 }
    );
  }
}
