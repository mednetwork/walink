import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { checkJoinLookupRateLimit } from "@/lib/daily-stamp-code";
import {
  ensureCustomerIdentity,
  generateUniqueMemberCode,
  loadCustomerWalletPayload,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import { isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";

export const dynamic = "force-dynamic";

const WEAK_PINS = new Set([
  "0000",
  "1111",
  "2222",
  "3333",
  "4444",
  "5555",
  "6666",
  "7777",
  "8888",
  "9999",
  "1234",
  "4321",
  "2580",
]);

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const rate = checkJoinLookupRateLimit(getClientIp(req), "wallet-register");
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: `تم إجراء محاولات كثيرة. يرجى الانتظار ${rate.retryAfterMinutes} دقيقة.`,
        },
        { status: 429 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      name?: string;
      phone?: string;
      pin?: string;
      storeSlug?: string;
      loyaltyType?: string;
      lang?: string;
    };

    const lang: "ar" | "fr" | "es" =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const cleanName = typeof body.name === "string" ? body.name.trim() : "";
    if (cleanName.length < 2 || cleanName.length > 80) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Veuillez saisir votre nom complet (2 caractères minimum)"
              : lang === "es"
                ? "Introduce tu nombre completo (mínimo 2 caracteres)"
                : "يرجى إدخال الاسم الكامل (حرفين على الأقل)",
        },
        { status: 400 }
      );
    }

    const normalizedPhone = normalizeMoroccanPhone(String(body.phone || ""));
    if (!isValidMoroccanPhone(normalizedPhone)) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Veuillez saisir un numéro de téléphone marocain valide"
              : lang === "es"
                ? "Introduce un número de teléfono marroquí válido"
                : "يرجى إدخال رقم هاتف مغربي صحيح",
        },
        { status: 400 }
      );
    }

    const rawPin = typeof body.pin === "string" ? body.pin.trim() : "";
    if (rawPin.length > 0) {
      if (!/^\d{4}$/.test(rawPin)) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Le code PIN doit contenir exactement 4 chiffres"
                : lang === "es"
                  ? "El PIN debe contener exactamente 4 dígitos"
                  : "الرمز السري يجب أن يتكون من 4 أرقام حصراً",
          },
          { status: 400 }
        );
      }
      if (WEAK_PINS.has(rawPin)) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Choisissez un code PIN plus sécurisé (évitez 0000, 1234, etc.)"
                : lang === "es"
                  ? "Elige un PIN más seguro (evita 0000, 1234, etc.)"
                  : "يرجى اختيار رمز سري أقوى (تجنب 0000 أو 1111 أو 1234)",
          },
          { status: 400 }
        );
      }
    }

    // Prevent takeover: reject phones already owning a CustomerIdentity or Customer card
    const [existingIdentityCount, existingCardCount] = await Promise.all([
      prisma.customerIdentity.count({ where: { phone: normalizedPhone } }),
      prisma.customer.count({ where: { phone: normalizedPhone } }),
    ]);

    if (existingIdentityCount > 0 || existingCardCount > 0) {
      return NextResponse.json(
        {
          requiresUnlock: true,
          error:
            lang === "fr"
              ? "Ce numéro est déjà inscrit. Utilisez l'onglet Récupération pour ouvrir votre portefeuille."
              : lang === "es"
                ? "Este número ya está registrado. Usa la pestaña Recuperar para abrir tu cartera."
                : "هذا الرقم مسجل مسبقاً. يرجى استخدام تبويب «استرجاع بطاقاتي» لفتح محفظتك.",
        },
        { status: 409 }
      );
    }

    const cleanSlug =
      typeof body.storeSlug === "string" ? body.storeSlug.trim() : "";

    let selectedMerchant: {
      id: string;
      slug: string;
      name: string;
      loyaltyMode: string;
      isActive: boolean;
    } | null = null;

    if (cleanSlug) {
      selectedMerchant = await prisma.merchant.findUnique({
        where: { slug: cleanSlug },
        select: {
          id: true,
          slug: true,
          name: true,
          loyaltyMode: true,
          isActive: true,
        },
      });
      if (!selectedMerchant || !selectedMerchant.isActive) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Boutique introuvable ou inactive"
                : lang === "es"
                  ? "Tienda no encontrada o inactiva"
                  : "المتجر غير موجود أو غير نشط حالياً",
          },
          { status: 404 }
        );
      }
    }

    let createdPassSerial: string | null = null;

    if (selectedMerchant) {
      const merchant = selectedMerchant;
      const effectiveLoyaltyType =
        merchant.loyaltyMode === "CASHBACK"
          ? "CASHBACK"
          : merchant.loyaltyMode === "BOTH" && body.loyaltyType === "CASHBACK"
            ? "CASHBACK"
            : "STAMPS";

      const createdCard = await prisma.$transaction(async (tx) => {
        const memberCode = await generateUniqueMemberCode(merchant.id, tx);
        const passSerial = crypto.randomUUID();
        const pinToSave = rawPin || memberCode;

        const customer = await tx.customer.create({
          data: {
            merchantId: merchant.id,
            name: cleanName,
            phone: normalizedPhone,
            memberCode,
            passSerial,
            securityPin: pinToSave,
            failedPinAttempts: 0,
            loyaltyType: effectiveLoyaltyType,
            stamps: 0,
            cashbackBalance: 0,
            totalCashbackEarned: 0,
            totalVisits: 0,
            isActivated: false,
            walletType: "WEBPASS",
          },
          select: { id: true, passSerial: true },
        });

        await tx.transaction.create({
          data: {
            merchantId: merchant.id,
            customerId: customer.id,
            type: "CARD_CREATED",
            stampsDelta: 0,
            cashbackDelta: 0,
            staffName: "النظام",
            note: "إنشاء بطاقة عبر التطبيق (بانتظار التفعيل عند أول زيارة)",
          },
        });

        return customer;
      });

      createdPassSerial = createdCard.passSerial;
    }

    await ensureCustomerIdentity({
      phone: normalizedPhone,
      name: cleanName,
      defaultPassSerial: createdPassSerial,
    });

    const wallet = await loadCustomerWalletPayload(normalizedPhone, {
      ensureForExistingCards: true,
    });

    const res = NextResponse.json(
      {
        success: true,
        identity: wallet?.identity ?? null,
        cards: wallet?.cards ?? [],
        defaultPassSerial: createdPassSerial,
      },
      { status: 201 }
    );

    await setCustomerSessionCookie(
      res,
      normalizedPhone,
      req.headers.get("host")
    );
    return res;
  } catch (error) {
    console.error("[WalletRegister] POST error:", error);
    return NextResponse.json(
      { error: "تعذر إنشاء المحفظة حالياً، يرجى المحاولة لاحقاً" },
      { status: 500 }
    );
  }
}
