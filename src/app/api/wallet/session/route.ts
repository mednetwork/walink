import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  CUSTOMER_COOKIE_NAME,
  buildCustomerCookieOptions,
  ensureCustomerIdentity,
  loadCustomerWalletPayload,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import {
  checkJoinLookupRateLimit,
  ensureMerchantDailySalt,
  timingSafeCompare,
  verifyDailyStampCode,
} from "@/lib/daily-stamp-code";
import { isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface LockedCustomerPinRow {
  id: string;
  failedPinAttempts: number;
  pinLockedUntil: Date | string | null;
}

function normalizeCustomerNameForMatch(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase()
    .replace(/[^\w\u0600-\u06FF\u00C0-\u024F\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function doesFirstNameMatchRegistered(
  providedRaw: string,
  candidateNames: string[]
): boolean {
  const providedFull = normalizeCustomerNameForMatch(providedRaw);
  const providedFirst = providedFull.split(" ")[0] || "";
  if (providedFirst.length < 2) return false;

  for (const candidateRaw of candidateNames) {
    const candidateFull = normalizeCustomerNameForMatch(candidateRaw);
    if (!candidateFull) continue;
    const candidateTokens = candidateFull.split(" ").filter(Boolean);
    const candidateFirst = candidateTokens[0] || "";
    if (
      providedFull === candidateFull ||
      (candidateFirst.length >= 2 && providedFirst === candidateFirst) ||
      (providedFull.length >= 2 && candidateTokens.includes(providedFull))
    ) {
      return true;
    }
  }
  return false;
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
      firstName?: string;
      name?: string;
      pin?: string;
      dailyCode?: string;
      lang?: string;
    };

    const lang: "ar" | "fr" | "es" =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const hostHeader = req.headers.get("host");

    // 1. Unauthenticated bootstrap escalation is permanently disabled (C-02)
    if (body.mode === "bootstrap") {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Veuillez ouvrir votre portefeuille depuis /wallet avec votre téléphone, votre prénom et le code du jour."
              : lang === "es"
                ? "Abre tu cartera desde /wallet con tu teléfono, tu nombre y el código del día."
                : "يرجى فتح محفظتك من /wallet باستخدام رقم هاتفك واسمك المسجل وكود اليوم.",
        },
        { status: 403 }
      );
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

    const providedFirstName = String(body.firstName || body.name || "").trim();
    if (normalizeCustomerNameForMatch(providedFirstName).length < 2) {
      return NextResponse.json(
        {
          requiresNameVerification: true,
          error:
            lang === "fr"
              ? "Veuillez saisir le prénom enregistré sur votre carte pour confirmer votre identité."
              : lang === "es"
                ? "Introduce el nombre registrado en tu tarjeta para confirmar tu identidad."
                : "يرجى إدخال اسمك الأول المسجل على البطاقة لتأكيد هويتك.",
        },
        { status: 400 }
      );
    }

    // Require at least one organically activated card (isActivated === true AND totalVisits >= 1)
    // to completely block malicious-merchant CSV-import or unactivated /api/join hijacks (C-01).
    const [customerStores, identityRow] = await Promise.all([
      prisma.customer.findMany({
        where: {
          phone: normalizedPhone,
          isActivated: true,
          totalVisits: { gte: 1 },
          merchant: { isActive: true },
        },
        select: {
          merchantId: true,
          name: true,
          merchant: {
            select: {
              id: true,
              slug: true,
              selfStampDailySalt: true,
            },
          },
        },
      }),
      prisma.customerIdentity.findUnique({
        where: { phone: normalizedPhone },
        select: { name: true },
      }),
    ]);

    if (customerStores.length === 0) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? "Aucune carte activée en magasin n'est associée à ce numéro. Activez d'abord votre carte en caisse."
              : lang === "es"
                ? "No hay ninguna tarjeta activada en tienda para este número. Activa primero tu tarjeta en caja."
                : "لا توجد بطاقة مفعّلة في المتجر لهذا الرقم بعد. يرجى تفعيل بطاقتك لدى الكاشير أولاً.",
        },
        { status: 404 }
      );
    }

    const uniqueMerchants = new Map<
      string,
      { id: string; slug: string; selfStampDailySalt: string | null; customerNames: string[] }
    >();
    for (const row of customerStores) {
      const existingEntry = uniqueMerchants.get(row.merchant.id);
      if (!existingEntry) {
        uniqueMerchants.set(row.merchant.id, {
          ...row.merchant,
          customerNames: row.name ? [row.name] : [],
        });
      } else if (row.name) {
        existingEntry.customerNames.push(row.name);
      }
    }

    const merchantSalts = await Promise.all(
      Array.from(uniqueMerchants.values()).map(async (m) => ({
        merchantId: m.id,
        customerNames: m.customerNames,
        salt: await ensureMerchantDailySalt(m.id, m.selfStampDailySalt, m.slug),
      }))
    );

    const lockResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedCustomerPinRow[]>`
        SELECT id, failedPinAttempts, pinLockedUntil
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

      const matchedEntries = merchantSalts.filter(({ merchantId, salt }) =>
        verifyDailyStampCode(cleanCode, merchantId, salt)
      );

      const candidateNames = [
        ...(identityRow?.name ? [identityRow.name] : []),
        ...matchedEntries.flatMap((entry) => entry.customerNames),
      ];

      const matched =
        matchedEntries.length > 0 &&
        doesFirstNameMatchRegistered(providedFirstName, candidateNames);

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
