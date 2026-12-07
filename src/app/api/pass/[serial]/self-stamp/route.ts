import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getCachedStandByCode } from "@/lib/cache";
import { timingSafeCompare } from "@/lib/daily-stamp-code";
import { parseWalinkQrValue } from "@/lib/qr-parse";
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
  { params }: { params: { serial: string } }
) {
  try {
    const { serial } = params;
    const body = (await req.json().catch(() => ({}))) as {
      qrValue?: string;
      manualFallback?: boolean;
      code?: string;
      lang?: string;
    };

    const lang: Locale =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const customer = await prisma.customer.findUnique({
      where: { passSerial: serial },
      select: {
        id: true,
        merchantId: true,
        loyaltyType: true,
        passSerial: true,
        merchant: {
          select: SELF_STAMP_MERCHANT_SELECT,
        },
      },
    });

    if (!customer || !customer.merchant || !customer.merchant.isActive) {
      return NextResponse.json(
        {
          errorCode: "VALIDATION_ERROR",
          error:
            lang === "fr"
              ? "Carte ou boutique introuvable."
              : lang === "es"
                ? "Tarjeta o tienda no encontrada."
                : "تعذر العثور على البطاقة أو المتجر.",
        },
        { status: 404 }
      );
    }

    const { merchant } = customer;

    if (
      merchant.stampMethod !== "CUSTOMER_QR" ||
      !merchant.selfStampDailySalt ||
      !merchant.selfStampToken
    ) {
      return NextResponse.json(
        {
          errorCode: "VALIDATION_ERROR",
          error:
            lang === "fr"
              ? "Le tampon par scan client n'est pas activé pour cette boutique."
              : lang === "es"
                ? "El auto-sello por QR no está activado para esta tienda."
                : "نظام الختم الذاتي بالكود غير مفعّل لهذا المتجر.",
        },
        { status: 403 }
      );
    }

    const rawCode = typeof body.code === "string" ? body.code.trim() : "";
    if (!/^\d{4}$/.test(rawCode)) {
      return NextResponse.json(
        {
          errorCode: "INVALID_DAILY_CODE",
          error:
            lang === "fr"
              ? "Veuillez saisir le code du jour à 4 chiffres remis par la caisse."
              : lang === "es"
                ? "Introduce el código del día de 4 dígitos de la caja."
                : "يرجى إدخال كود اليوم المكون من 4 أرقام من الكاشير.",
        },
        { status: 400 }
      );
    }

    const rawQr = typeof body.qrValue === "string" ? body.qrValue.trim() : "";
    const manualFallback = Boolean(body.manualFallback);

    if (!manualFallback) {
      const parsedQr = parseWalinkQrValue(rawQr);
      const wrongStoreMsg =
        lang === "fr"
          ? `Ce code QR ne correspond pas à ${merchant.name}. Scannez le QR affiché en caisse.`
          : lang === "es"
            ? `Este código QR no corresponde a ${merchant.name}. Escanea el QR de caja.`
            : `هذا الـ QR لا يخص متجر ${merchant.name}. يرجى مسح QR الكاونتر الصحيح للمتجر.`;

      if (parsedQr.kind === "JOIN") {
        if (parsedQr.slug.toLowerCase() !== merchant.slug.toLowerCase()) {
          return NextResponse.json(
            { errorCode: "WRONG_STORE_QR", error: wrongStoreMsg },
            { status: 400 }
          );
        }
      } else if (parsedQr.kind === "STAMP") {
        const qrToken = parsedQr.token;
        const expectedToken = merchant.selfStampToken;
        const tokenValid =
          typeof qrToken === "string" &&
          qrToken.length > 0 &&
          typeof expectedToken === "string" &&
          expectedToken.length > 0 &&
          timingSafeCompare(qrToken, expectedToken);
        if (parsedQr.slug.toLowerCase() !== merchant.slug.toLowerCase() || !tokenValid) {
          return NextResponse.json(
            { errorCode: "WRONG_STORE_QR", error: wrongStoreMsg },
            { status: 400 }
          );
        }
      } else if (parsedQr.kind === "STAND") {
        const stand = await getCachedStandByCode(parsedQr.code);
        if (!stand || stand.merchantId !== merchant.id) {
          return NextResponse.json(
            { errorCode: "WRONG_STORE_QR", error: wrongStoreMsg },
            { status: 400 }
          );
        }
      } else {
        return NextResponse.json(
          { errorCode: "WRONG_STORE_QR", error: wrongStoreMsg },
          { status: 400 }
        );
      }
    }

    const result = await executeCustomerSelfStamp({
      merchant,
      clientIp: getRequestClientIp(req),
      rawCode,
      lang,
      target: { kind: "CUSTOMER_ID", customerId: customer.id },
      staffLabel: manualFallback ? "ختم ذاتي (التطبيق)" : "ختم ذاتي (كاميرا التطبيق)",
    });

    return NextResponse.json(result);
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
    console.error("[PassSelfStamp] POST error:", error);
    return NextResponse.json(
      { error: "تعذر إضافة الختم حالياً، يرجى المحاولة مرة أخرى." },
      { status: 500 }
    );
  }
}
