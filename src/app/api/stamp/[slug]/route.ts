import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";
import { timingSafeCompare, verifyJoinStampProof } from "@/lib/daily-stamp-code";
import { Locale } from "@/lib/i18n/translations";
import {
  executeCustomerSelfStamp,
  getRequestClientIp,
  SELF_STAMP_MERCHANT_SELECT,
  SelfStampBusinessError,
} from "@/lib/self-stamp-service";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const body = (await req.json().catch(() => ({}))) as {
      token?: string;
      joinProof?: string;
      phone?: string;
      code?: string;
      lang?: string;
    };

    const lang: Locale =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const providedToken =
      typeof body.token === "string" ? body.token.trim() : "";
    const providedJoinProof =
      typeof body.joinProof === "string" ? body.joinProof.trim() : "";
    const rawPhone = typeof body.phone === "string" ? body.phone.trim() : "";
    const rawCode = typeof body.code === "string" ? body.code.trim() : "";

    const merchant = await prisma.merchant.findUnique({
      where: { slug },
      select: SELF_STAMP_MERCHANT_SELECT,
    });

    const hasValidStaticToken =
      Boolean(merchant?.selfStampToken) &&
      timingSafeCompare(providedToken, merchant?.selfStampToken || "");

    const hasValidJoinProof =
      Boolean(merchant?.selfStampDailySalt) &&
      Boolean(merchant?.id) &&
      verifyJoinStampProof(
        providedJoinProof,
        merchant?.id || "",
        merchant?.selfStampDailySalt || ""
      );

    if (
      !merchant ||
      !merchant.isActive ||
      merchant.stampMethod !== "CUSTOMER_QR" ||
      !merchant.selfStampDailySalt ||
      (!hasValidStaticToken && !hasValidJoinProof)
    ) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Ce QR de validation n'est pas actif pour cette boutique."
              : lang === "es"
                ? "Este código QR de sello no está activo para esta tienda."
                : "رابط أو كود الختم غير صالح أو غير مفعّل لهذا المتجر.",
        },
        { status: 403 }
      );
    }

    const normalizedPhone = normalizeMoroccanPhone(rawPhone);
    if (!isValidMoroccanPhone(normalizedPhone)) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Numéro invalide : veuillez saisir un numéro marocain à 10 chiffres (ex: 0612345678)."
              : lang === "es"
                ? "Número no válido: introduce un número marroquí de 10 dígitos (ej: 0612345678)."
                : "رقم الهاتف غير صحيح. يرجى إدخال رقم مغربي من 10 أرقام (مثال: 0612345678).",
        },
        { status: 400 }
      );
    }

    const result = await executeCustomerSelfStamp({
      merchant,
      clientIp: getRequestClientIp(req),
      rawCode,
      lang,
      target: { kind: "PHONE", normalizedPhone },
      staffLabel: hasValidJoinProof && !hasValidStaticToken ? "ختم ذاتي (QR الموحد)" : "ختم ذاتي (QR)",
    });

    return NextResponse.json({
      success: result.success,
      isRewardUnlocked: result.isRewardUnlocked,
      isFirstActivation: result.isFirstActivation,
      message: result.message,
      customer: {
        name: result.customer.name,
        passSerial: result.customer.passSerial,
        stamps: result.customer.stamps,
        stampsRequired: result.customer.stampsRequired,
      },
    });
  } catch (error: unknown) {
    if (error instanceof SelfStampBusinessError) {
      return NextResponse.json(
        {
          errorCode: error.code,
          error: error.message,
          message: error.message,
          ...(error.passSerial ? { passSerial: error.passSerial } : {}),
          ...(error.customerSnapshot ? { customer: error.customerSnapshot } : {}),
        },
        { status: error.status }
      );
    }
    console.error("[SelfStamp] POST error:", error);
    return NextResponse.json(
      { error: "تعذر إضافة الختم حالياً، يرجى المحاولة مرة أخرى." },
      { status: 500 }
    );
  }
}
