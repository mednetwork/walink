import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  CUSTOMER_COOKIE_NAME,
  buildCustomerCookieOptions,
  ensureCustomerIdentity,
  loadCustomerWalletPayload,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import { verifyPassBootstrapToken } from "@/lib/customer-session-token";
import {
  checkJoinLookupRateLimit,
  ensureMerchantDailySalt,
  timingSafeCompare,
  verifyDailyStampCode,
} from "@/lib/daily-stamp-code";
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

interface LockedCustomerPinRow {
  id: string;
  securityPin: string | null;
  failedPinAttempts: number;
  pinLockedUntil: Date | string | null;
}

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      mode?: string;
      passSerial?: string;
      bootstrapToken?: string;
      phone?: string;
      pin?: string;
      dailyCode?: string;
      lang?: string;
    };

    const lang: "ar" | "fr" | "es" =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const hostHeader = req.headers.get("host");

    // 1. Silent Bootstrap Mode from a server-signed /pass/[serial] bootstrapToken
    if (body.mode === "bootstrap") {
      const serial = typeof body.passSerial === "string" ? body.passSerial.trim() : "";
      if (!serial || serial.length < 6 || serial.length > 64) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Code de carte invalide"
                : lang === "es"
                  ? "Código de tarjeta no válido"
                  : "رمز البطاقة غير صالح",
          },
          { status: 400 },
        );
      }

      const isValidToken = await verifyPassBootstrapToken(body.bootstrapToken, serial);
      if (!isValidToken) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Jeton de session invalide ou expiré"
                : lang === "es"
                  ? "Token de sesión inválido o caducado"
                  : "رمز التحقق غير صالح أو منتهي الصلاحية",
          },
          { status: 401 },
        );
      }

      const customer = await prisma.customer.findUnique({
        where: { passSerial: serial },
        select: { phone: true, name: true, passSerial: true, isActivated: true },
      });

      if (!customer) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Carte introuvable"
                : lang === "es"
                  ? "Tarjeta no encontrada"
                  : "البطاقة غير موجودة",
          },
          { status: 404 },
        );
      }

      const cardsCount = await prisma.customer.count({
        where: { phone: customer.phone },
      });

      if (customer.isActivated === false && cardsCount > 1) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? "Veuillez activer cette carte en magasin ou déverrouiller votre portefeuille avec le code du jour."
                : lang === "es"
                  ? "Activa esta tarjeta en tienda o desbloquea tu cartera con el código del día."
                  : "يرجى تفعيل هذه البطاقة في المتجر أو فتح محفظتك باستخدام كود اليوم.",
          },
          { status: 403 },
        );
      }

      const identity = await ensureCustomerIdentity({
        phone: customer.phone,
        name: customer.name,
        defaultPassSerial: customer.passSerial,
      });

      const res = NextResponse.json({
        success: true,
        defaultPassSerial: identity.defaultPassSerial || customer.passSerial,
        referralCode: identity.referralCode,
      });

      await setCustomerSessionCookie(res, customer.phone, hostHeader);
      return res;
    }

    // 2. Phone + Store Cashier Daily Code Unlock Mode on /wallet
    const rateLimit = checkJoinLookupRateLimit(getClientIp(req), "wallet-unlock");
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? `Trop de tentatives. Veuillez patienter ${rateLimit.retryAfterMinutes} minute(s).`
              : lang === "es"
                ? `Demasiados intentos. Por favor, espera ${rateLimit.retryAfterMinutes} minuto(s).`
                : `تم إجراء محاولات كثيرة. يرجى الانتظار ${rateLimit.retryAfterMinutes} دقيقة.`,
          locked: true,
          minutesLeft: rateLimit.retryAfterMinutes,
        },
        { status: 423 }
      );
    }

    const normalizedPhone = normalizeMoroccanPhone(String(body.phone || ""));
    const cleanCode = String(body.dailyCode || body.pin || "").trim();

    if (!isValidMoroccanPhone(normalizedPhone)) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Veuillez saisir un numéro de téléphone marocain valide"
              : lang === "es"
                ? "Por favor, introduce un número de teléfono marroquí válido"
                : "يرجى إدخال رقم هاتف مغربي صحيح",
        },
        { status: 400 }
      );
    }

    if (!/^\d{4}$/.test(cleanCode)) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Veuillez saisir le code du jour à 4 chiffres remis par la caisse"
              : lang === "es"
                ? "Por favor, introduce el código del día de 4 dígitos de la caja"
                : "يرجى إدخال كود اليوم المكون من 4 أرقام من الكاشير",
        },
        { status: 400 }
      );
    }

    // Optional App Store / Google Play Review demo bypass configured strictly via env vars
    const reviewPhone = normalizeMoroccanPhone(
      process.env.APPLE_REVIEW_PHONE || ""
    );
    const reviewCode = (process.env.APPLE_REVIEW_CODE || "").trim();
    const isEnvReviewMatch =
      Boolean(reviewPhone) &&
      /^\d{4}$/.test(reviewCode) &&
      timingSafeCompare(normalizedPhone, reviewPhone) &&
      timingSafeCompare(cleanCode, reviewCode);

    if (isEnvReviewMatch) {
      await ensureCustomerIdentity({
        phone: normalizedPhone,
        name: "Apple Review Demo",
      });
      const reviewWallet = await loadCustomerWalletPayload(normalizedPhone, {
        ensureForExistingCards: true,
      });
      const res = NextResponse.json({
        success: true,
        identity: reviewWallet?.identity ?? null,
        cards: reviewWallet?.cards ?? [],
      });
      await setCustomerSessionCookie(res, normalizedPhone, hostHeader);
      return res;
    }

    const customerStores = await prisma.customer.findMany({
      where: {
        phone: normalizedPhone,
        merchant: { isActive: true },
      },
      select: {
        merchantId: true,
        merchant: {
          select: {
            id: true,
            slug: true,
            selfStampDailySalt: true,
          },
        },
      },
    });

    if (customerStores.length === 0) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Aucune carte n'est enregistrée avec ce numéro"
              : lang === "es"
                ? "No hay ninguna tarjeta registrada con este número"
                : "لا توجد بطاقة مسجلة بهذا الرقم",
        },
        { status: 404 }
      );
    }

    const uniqueMerchants = new Map<
      string,
      { id: string; slug: string; selfStampDailySalt: string | null }
    >();
    for (const row of customerStores) {
      if (!uniqueMerchants.has(row.merchant.id)) {
        uniqueMerchants.set(row.merchant.id, row.merchant);
      }
    }

    const merchantSalts = await Promise.all(
      Array.from(uniqueMerchants.values()).map(async (m) => ({
        merchantId: m.id,
        salt: await ensureMerchantDailySalt(m.id, m.selfStampDailySalt, m.slug),
      }))
    );

    const lockResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedCustomerPinRow[]>`
        SELECT id, securityPin, failedPinAttempts, pinLockedUntil
        FROM Customer
        WHERE phone = ${normalizedPhone}
        FOR UPDATE
      `;

      if (!rows || rows.length === 0) {
        return { status: "not_found" as const };
      }

      const now = new Date();
      let maxLockUntil: Date | null = null;
      let maxFailedAttempts = 0;

      for (const row of rows) {
        if (row.pinLockedUntil) {
          const dt = new Date(row.pinLockedUntil);
          if (dt > now && (!maxLockUntil || dt > maxLockUntil)) {
            maxLockUntil = dt;
          }
        }
        if (row.failedPinAttempts > maxFailedAttempts) {
          maxFailedAttempts = row.failedPinAttempts;
        }
      }

      if (maxLockUntil) {
        const minutesLeft = Math.max(
          1,
          Math.ceil((maxLockUntil.getTime() - now.getTime()) / 60_000)
        );
        return { status: "locked" as const, minutesLeft };
      }

      const matchedDaily = merchantSalts.some(({ merchantId, salt }) =>
        verifyDailyStampCode(cleanCode, merchantId, salt)
      );
      const matchedPersonalPin = rows.some((row) => {
        const storedPin = typeof row.securityPin === "string" ? row.securityPin.trim() : "";
        if (!/^\d{4}$/.test(storedPin) || WEAK_PINS.has(storedPin)) {
          return false;
        }
        return timingSafeCompare(cleanCode, storedPin);
      });
      const matched = matchedDaily || matchedPersonalPin;

      if (!matched) {
        const nextAttempts = maxFailedAttempts + 1;
        if (nextAttempts >= 5) {
          const lockedUntil = new Date(now.getTime() + 15 * 60 * 1000);
          await tx.customer.updateMany({
            where: { phone: normalizedPhone },
            data: {
              failedPinAttempts: 0,
              pinLockedUntil: lockedUntil,
            },
          });
          return { status: "newly_locked" as const, minutesLeft: 15 };
        }

        await tx.customer.updateMany({
          where: { phone: normalizedPhone },
          data: { failedPinAttempts: nextAttempts },
        });
        return {
          status: "wrong_pin" as const,
          attemptsRemaining: 5 - nextAttempts,
        };
      }

      await tx.customer.updateMany({
        where: { phone: normalizedPhone },
        data: {
          failedPinAttempts: 0,
          pinLockedUntil: null,
        },
      });

      return { status: "ok" as const };
    });

    if (lockResult.status === "not_found") {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Aucune carte n'est enregistrée avec ce numéro"
              : lang === "es"
                ? "No hay ninguna tarjeta registrada con este número"
                : "لا توجد بطاقة مسجلة بهذا الرقم",
        },
        { status: 404 }
      );
    }

    if (lockResult.status === "locked" || lockResult.status === "newly_locked") {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? `Tentatives de récupération bloquées temporairement pendant ${lockResult.minutesLeft} minute(s). Demandez l'aide du caissier en magasin.`
              : lang === "es"
                ? `Intentos de recuperación bloqueados temporalmente durante ${lockResult.minutesLeft} minuto(s). Pide ayuda al cajero en la tienda.`
                : `تم قفل محاولات الاسترجاع مؤقتاً لمدة ${lockResult.minutesLeft} دقيقة. يرجى طلب مساعدة الكاشير في المتجر.`,
          locked: true,
          minutesLeft: lockResult.minutesLeft,
        },
        { status: 423 }
      );
    }

    if (lockResult.status === "wrong_pin") {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? `Code du jour incorrect (${lockResult.attemptsRemaining} essai(s) restant(s)). Demandez le bon code en caisse.`
              : lang === "es"
                ? `Código del día incorrecto (quedan ${lockResult.attemptsRemaining} intento(s)). Solicita el código correcto en caja.`
                : `كود اليوم غير صحيح (تبقى ${lockResult.attemptsRemaining} محاولات). اطلب الكود الصحيح من الكاشير في المتجر.`,
          attemptsRemaining: lockResult.attemptsRemaining,
        },
        { status: 401 }
      );
    }

    const wallet = await loadCustomerWalletPayload(normalizedPhone, {
      ensureForExistingCards: true,
    });

    const res = NextResponse.json({
      success: true,
      identity: wallet?.identity ?? null,
      cards: wallet?.cards ?? [],
    });

    await setCustomerSessionCookie(res, normalizedPhone, hostHeader);
    return res;
  } catch (error) {
    console.error("Wallet session POST error:", error);
    return NextResponse.json(
      { error: "Failed to open wallet session" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const opts = buildCustomerCookieOptions(req.headers.get("host"));
  const res = NextResponse.json({ success: true });
  res.cookies.set(CUSTOMER_COOKIE_NAME, "", {
    ...opts,
    maxAge: 0,
  });
  return res;
}
