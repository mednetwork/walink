import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { normalizeMoroccanPhone, isValidMoroccanPhone } from "@/lib/utils";
import { getCachedMerchantPublicBySlug } from "@/lib/cache";
import {
  checkJoinLookupRateLimit,
  ensureMerchantDailySalt,
  verifyDailyStampCode,
} from "@/lib/daily-stamp-code";
import { formatCashbackBalance } from "@/lib/cashback";
import {
  ensureCustomerIdentity,
  readCustomerSessionFromRequest,
  resolveIdentityReferralForMerchant,
  setCustomerSessionCookie,
} from "@/lib/customer-session";

export const dynamic = "force-dynamic";

function getJoinClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

function maskPhone(phone: string): string {
  const clean = phone.replace(/\D/g, "");
  if (clean.length < 4) return "•••";
  return clean.slice(0, 2) + "••••••" + clean.slice(-2);
}

function maskName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "•••";
  const first = trimmed.charAt(0);
  return `${first}••••`;
}

export async function POST(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const body = await req.json();
    const urlRef = req.nextUrl?.searchParams?.get("ref") || null;
    const rawRef = body.ref || body.refCode || urlRef;
    const ref = typeof rawRef === "string" ? rawRef.trim() : null;
    const {
      mode,
      name,
      phone,
      loyaltyType: requestedLoyaltyType,
      securityPin,
      dailyCode,
      lang: rawLang,
    } = body;
    const lang = rawLang === "fr" || rawLang === "es" ? rawLang : "ar";

    if (mode === "lookup") {
      const rateLimit = checkJoinLookupRateLimit(getJoinClientIp(req), slug);
      if (!rateLimit.allowed) {
        return NextResponse.json(
          {
            error:
              lang === "fr"
                ? `Trop de vérifications. Réessayez dans ${rateLimit.retryAfterMinutes} min.`
                : lang === "es"
                  ? `Demasiadas consultas. Inténtalo en ${rateLimit.retryAfterMinutes} min.`
                  : `تم إجراء محاولات كثيرة. يرجى الانتظار ${rateLimit.retryAfterMinutes} دقيقة.`,
          },
          { status: 429 }
        );
      }
    }

    const walletSession = await readCustomerSessionFromRequest(req);
    const rawInputPhone =
      typeof phone === "string" && phone.trim()
        ? phone
        : mode !== "lookup" && walletSession?.phone
          ? walletSession.phone
          : "";

    if (!rawInputPhone) {
      const missingPhoneMsg =
        lang === "fr"
          ? "Veuillez saisir votre numéro de téléphone"
          : lang === "es"
          ? "Por favor introduce tu número de teléfono"
          : "يرجى إدخال رقم الهاتف";
      return NextResponse.json(
        { error: missingPhoneMsg },
        { status: 400 }
      );
    }

    const normalizedPhone = normalizeMoroccanPhone(rawInputPhone);
    if (!isValidMoroccanPhone(normalizedPhone)) {
      const invalidPhoneMsg =
        lang === "fr"
          ? "Numéro invalide : veuillez saisir un numéro marocain à 10 chiffres (ex: 0612345678)"
          : lang === "es"
          ? "Número no válido: introduce un número marroquí de 10 dígitos (ej: 0612345678)"
          : "رقم الهاتف غير صحيح. يجب أن يتكون من 10 أرقام مغربية (مثلاً: 0612345678)";
      return NextResponse.json(
        { error: invalidPhoneMsg },
        { status: 400 }
      );
    }

    const merchant = await getCachedMerchantPublicBySlug(slug);

    if (!merchant) {
      return NextResponse.json(
        { error: "المتجر التجاري غير موجود" },
        { status: 404 }
      );
    }

    if (!merchant.isActive) {
      return NextResponse.json(
        { error: "هذا المتجر غير نشط حالياً" },
        { status: 400 }
      );
    }

    // Check if customer already exists for this merchant and phone
    const existingCustomer = await prisma.customer.findUnique({
      where: {
        merchantId_phone: {
          merchantId: merchant.id,
          phone: normalizedPhone,
        },
      },
      select: {
        id: true,
        name: true,
        phone: true,
        loyaltyType: true,
        memberCode: true,
        securityPin: true,
        failedPinAttempts: true,
        pinLockedUntil: true,
        passSerial: true,
      },
    });

    if (mode === "lookup") {
      if (!existingCustomer) {
        return NextResponse.json({
          exists: false,
          canSelfStamp: false,
        });
      }

      return NextResponse.json({
        exists: true,
        loyaltyType:
          existingCustomer.loyaltyType === "CASHBACK" ? "CASHBACK" : "STAMPS",
        maskedName: maskName(existingCustomer.name),
        maskedPhone: maskPhone(existingCustomer.phone),
        canSelfStamp:
          merchant.stampMethod === "CUSTOMER_QR" &&
          existingCustomer.loyaltyType !== "CASHBACK",
      });
    }

    if (existingCustomer) {
      if (walletSession?.phone === normalizedPhone) {
        await ensureCustomerIdentity({
          phone: normalizedPhone,
          name: existingCustomer.name,
          defaultPassSerial: existingCustomer.passSerial,
        });
        const res = NextResponse.json({
          existing: true,
          passSerial: existingCustomer.passSerial,
          message: "مرحباً بعودتك! تم فتح بطاقتك مباشرة.",
        });
        await setCustomerSessionCookie(
          res,
          normalizedPhone,
          req.headers.get("host")
        );
        return res;
      }

      const providedCode =
        typeof dailyCode === "string" && dailyCode.trim()
          ? dailyCode.trim()
          : typeof securityPin === "string"
            ? securityPin.trim()
            : "";

      if (providedCode.length > 0) {
        const recoverRate = checkJoinLookupRateLimit(
          getJoinClientIp(req),
          `${slug}:recover`
        );
        if (!recoverRate.allowed) {
          return NextResponse.json(
            {
              existing: true,
              locked: true,
              minsRemaining: recoverRate.retryAfterMinutes,
              error: `تم إجراء محاولات كثيرة. يرجى الانتظار ${recoverRate.retryAfterMinutes} دقيقة.`,
            },
            { status: 423 }
          );
        }

        const merchantSaltRow = await prisma.merchant.findUnique({
          where: { id: merchant.id },
          select: { selfStampDailySalt: true },
        });
        const dailySalt = await ensureMerchantDailySalt(
          merchant.id,
          merchantSaltRow?.selfStampDailySalt,
          merchant.slug
        );

        // Atomic row-locked Daily Cashier Code check prevents parallel brute-force bypasses (Write Skew)
        const pinResult = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM \`Customer\` WHERE id = ${existingCustomer.id} FOR UPDATE`;

          const locked = await tx.customer.findUnique({
            where: { id: existingCustomer.id },
            select: {
              id: true,
              failedPinAttempts: true,
              pinLockedUntil: true,
              passSerial: true,
            },
          });

          if (!locked) {
            return { status: "NOT_FOUND" as const };
          }

          if (locked.pinLockedUntil && new Date(locked.pinLockedUntil) > new Date()) {
            const diffMs = new Date(locked.pinLockedUntil).getTime() - Date.now();
            return {
              status: "LOCKED" as const,
              pinLockedUntil: locked.pinLockedUntil.toISOString(),
              minsRemaining: Math.max(1, Math.ceil(diffMs / 60000)),
            };
          }

          const isMatch = verifyDailyStampCode(providedCode, merchant.id, dailySalt);

          if (isMatch) {
            await tx.customer.update({
              where: { id: locked.id },
              data: {
                failedPinAttempts: 0,
                pinLockedUntil: null,
              },
            });
            return { status: "MATCH" as const, passSerial: locked.passSerial };
          }

          const newFailed = (locked.failedPinAttempts || 0) + 1;
          const isNowLocked = newFailed >= 5;
          const lockTimestamp = isNowLocked
            ? new Date(Date.now() + 15 * 60 * 1000)
            : null;

          await tx.customer.update({
            where: { id: locked.id },
            data: {
              failedPinAttempts: newFailed,
              pinLockedUntil: lockTimestamp,
            },
          });

          return {
            status: isNowLocked ? ("NEW_LOCK" as const) : ("WRONG" as const),
            attemptsRemaining: Math.max(0, 5 - newFailed),
            pinLockedUntil: lockTimestamp?.toISOString(),
          };
        });

        if (pinResult.status === "LOCKED") {
          return NextResponse.json(
            {
              existing: true,
              locked: true,
              pinLockedUntil: pinResult.pinLockedUntil,
              minsRemaining: pinResult.minsRemaining,
              error: `تم قفل محاولات الاسترجاع مؤقتاً لمدة ${pinResult.minsRemaining} دقيقة لحماية الحساب. يرجى مراجعة الكاشير في المتجر لإلغاء القفل فوراً.`,
            },
            { status: 423 }
          );
        }

        if (pinResult.status === "MATCH") {
          await ensureCustomerIdentity({
            phone: normalizedPhone,
            name: existingCustomer.name,
            defaultPassSerial: pinResult.passSerial,
          });
          const res = NextResponse.json({
            existing: true,
            passSerial: pinResult.passSerial,
            message: "مرحباً بعودتك! تم تأكيد الكود اليومي واسترجاع بطاقتك بنجاح.",
          });
          await setCustomerSessionCookie(
            res,
            normalizedPhone,
            req.headers.get("host")
          );
          return res;
        }

        if (pinResult.status === "NEW_LOCK") {
          return NextResponse.json(
            {
              existing: true,
              locked: true,
              attemptsRemaining: 0,
              pinLockedUntil: pinResult.pinLockedUntil,
              minsRemaining: 15,
              error:
                "تم إدخال كود اليوم 5 مرات بشكل خاطئ. تم قفل الاسترجاع مؤقتاً لمدة 15 دقيقة لحماية الحساب. يمكنك طلب المساعدة من الكاشير في المحل.",
            },
            { status: 423 }
          );
        }

        if (pinResult.status === "WRONG") {
          return NextResponse.json(
            {
              existing: true,
              requiresPin: true,
              attemptsRemaining: pinResult.attemptsRemaining,
              error: `كود اليوم غير صحيح (تبقى لك ${pinResult.attemptsRemaining} محاولات). اطلب كود اليوم الصحيح من الكاشير.`,
            },
            { status: 401 }
          );
        }
      }

      // Check lock status for empty-code preflight
      if (
        existingCustomer.pinLockedUntil &&
        new Date(existingCustomer.pinLockedUntil) > new Date()
      ) {
        const diffMs =
          new Date(existingCustomer.pinLockedUntil).getTime() - Date.now();
        const minsRemaining = Math.max(1, Math.ceil(diffMs / 60000));
        return NextResponse.json(
          {
            existing: true,
            locked: true,
            pinLockedUntil: existingCustomer.pinLockedUntil.toISOString(),
            minsRemaining,
            error: `تم قفل محاولات الاسترجاع مؤقتاً لمدة ${minsRemaining} دقيقة لحماية الحساب. يرجى مراجعة الكاشير في المتجر لإلغاء القفل فوراً.`,
          },
          { status: 423 }
        );
      }

      // 3. If caller did not provide daily code, prompt for the store cashier daily code
      return NextResponse.json({
        existing: true,
        requiresPin: true,
        maskedName: maskName(existingCustomer.name),
        maskedPhone: maskPhone(existingCustomer.phone),
        attemptsRemaining: Math.max(
          0,
          5 - (existingCustomer.failedPinAttempts || 0)
        ),
        message:
          "هذا الرقم مسجل مسبقاً. يرجى إدخال كود اليوم (4 أرقام) من الكاشير داخل المتجر لاسترجاع البطاقة.",
      });
    }

    let effectiveName = typeof name === "string" ? name.trim() : "";
    let inheritedPush: string | null = null;
    let inheritedPin: string | null = null;

    if (walletSession?.phone === normalizedPhone) {
      const [identityRow, siblingCards] = await Promise.all([
        prisma.customerIdentity.findUnique({
          where: { phone: normalizedPhone },
          select: { name: true },
        }),
        prisma.customer.findMany({
          where: { phone: normalizedPhone },
          select: { name: true, securityPin: true, pushSubscription: true },
        }),
      ]);
      if (!effectiveName) {
        effectiveName =
          identityRow?.name ||
          siblingCards.find((s) => s.name && s.name !== "زبون")?.name ||
          "زبون";
      }
      inheritedPin =
        siblingCards.find((s) => /^\d{4}$/.test(String(s.securityPin || "")))
          ?.securityPin || null;
      inheritedPush =
        siblingCards.find(
          (s) => s.pushSubscription && s.pushSubscription !== "browser-active"
        )?.pushSubscription ||
        siblingCards.find((s) => s.pushSubscription === "browser-active")
          ?.pushSubscription ||
        null;
    }

    // New Customer requires name
    if (!effectiveName) {
      return NextResponse.json(
        { error: "يرجى كتابة الاسم الكامل" },
        { status: 400 }
      );
    }

    // Generate a 12-code candidate pool & verify uniqueness in 1 batch query in parallel with referrer lookup
    const candidatePool = new Set<string>();
    while (candidatePool.size < 12) {
      candidatePool.add(Math.floor(1000 + Math.random() * 9000).toString());
    }
    const candidateCodes = Array.from(candidatePool);
    const trimmedRef = ref && typeof ref === "string" ? ref.trim() : "";

    const [takenCodeRows, explicitReferrer, identityReferral] = await Promise.all([
      prisma.customer.findMany({
        where: {
          merchantId: merchant.id,
          memberCode: { in: candidateCodes },
        },
        select: { memberCode: true },
      }),
      trimmedRef
        ? prisma.customer.findFirst({
            where: {
              merchantId: merchant.id,
              memberCode: trimmedRef,
            },
          })
        : Promise.resolve(null),
      resolveIdentityReferralForMerchant(normalizedPhone, merchant.id),
    ]);

    let referrerCustomer = explicitReferrer;
    if (!referrerCustomer && identityReferral.referrerMemberCode) {
      referrerCustomer = await prisma.customer.findFirst({
        where: {
          merchantId: merchant.id,
          memberCode: identityReferral.referrerMemberCode,
        },
      });
    }

    // Determine customer loyaltyType based on merchant mode (and referrer match on BOTH stores)
    let effectiveLoyaltyType: "STAMPS" | "CASHBACK" = "STAMPS";
    if (merchant.loyaltyMode === "CASHBACK") {
      effectiveLoyaltyType = "CASHBACK";
    } else if (merchant.loyaltyMode === "BOTH") {
      if (referrerCustomer?.loyaltyType === "CASHBACK") {
        effectiveLoyaltyType = "CASHBACK";
      } else if (referrerCustomer?.loyaltyType === "STAMPS") {
        effectiveLoyaltyType = "STAMPS";
      } else {
        effectiveLoyaltyType =
          requestedLoyaltyType === "CASHBACK" ? "CASHBACK" : "STAMPS";
      }
    }

    const takenCodeSet = new Set(takenCodeRows.map((c) => c.memberCode));
    let memberCode = candidateCodes.find((code) => !takenCodeSet.has(code)) || "";

    // Safe fallback only if all 12 random codes collided in a dense store
    if (!memberCode) {
      let fallbackCode = Date.now().toString().slice(-4);
      const existsFallback = await prisma.customer.findFirst({
        where: { merchantId: merchant.id, memberCode: fallbackCode },
        select: { id: true },
      });
      if (existsFallback) {
        fallbackCode = Math.floor(1000 + Math.random() * 9000).toString();
      }
      memberCode = fallbackCode;
    }

    const isCashback = effectiveLoyaltyType === "CASHBACK";
    const welcomeBonus = isCashback ? Number(merchant.welcomeCashback || 0) : 0;

    const isReferred = Boolean(referrerCustomer);

    // Determine custom security PIN, inherited PIN, or default to 4-digit memberCode
    const customPin =
      securityPin &&
      typeof securityPin === "string" &&
      /^\d{4}$/.test(securityPin.trim())
        ? securityPin.trim()
        : inheritedPin || memberCode;

    // Create new customer:
    // Organic customers receive their welcome gift immediately and are active.
    // Referred customers start unactivated (0 balance) until their first store visit.
    const initialStamps = isCashback ? 0 : isReferred ? 0 : 1;
    const initialCashback = isReferred ? 0 : welcomeBonus;

    // Create new customer and initial CARD_CREATED transaction atomically
    const newCustomer = await prisma.$transaction(async (tx) => {
      const created = await tx.customer.create({
        data: {
          merchantId: merchant.id,
          name: effectiveName,
          phone: normalizedPhone,
          memberCode,
          securityPin: customPin,
          failedPinAttempts: 0,
          loyaltyType: effectiveLoyaltyType,
          stamps: initialStamps,
          cashbackBalance: initialCashback,
          totalCashbackEarned: initialCashback,
          totalVisits: 0,
          referredByCode: referrerCustomer ? referrerCustomer.memberCode : null,
          isActivated: !isReferred,
          walletType: "WEBPASS",
          pushSubscription: inheritedPush,
        },
      });

      const welcomeTextAr = formatCashbackBalance(
        welcomeBonus,
        merchant.cashbackType,
        merchant.currency || "DH",
        "ar"
      );
      await tx.transaction.create({
        data: {
          merchantId: merchant.id,
          customerId: created.id,
          type: "CARD_CREATED",
          stampsDelta: initialStamps,
          cashbackDelta: initialCashback,
          staffName: "النظام",
          note: isReferred
            ? "إنشاء بطاقة عبر دعوة صديق (بانتظار التفعيل عند أول زيارة للمتجر) 🎁"
            : isCashback
            ? `تفعيل بطاقة كاش باك + هدية ترحيبية ${welcomeTextAr}`
            : "تفعيل بطاقة الأختام + أول ختم ترحيبي هدية 🎁",
        },
      });

      return created;
    });

    await ensureCustomerIdentity({
      phone: normalizedPhone,
      name: effectiveName,
      defaultPassSerial: newCustomer.passSerial,
    });

    const localizedWelcomeText = formatCashbackBalance(
      welcomeBonus,
      merchant.cashbackType,
      merchant.currency || "DH",
      lang
    );
    const res = NextResponse.json(
      {
        existing: false,
        passSerial: newCustomer.passSerial,
        isActivated: !isReferred,
        message: isReferred
          ? "تم إنشاء بطاقتك بنجاح! تفضل بزيارتنا لتفعيل هديتك الأولى."
          : isCashback
          ? lang === "fr"
            ? `Carte activée avec succès ! Bonus de bienvenue : ${localizedWelcomeText}`
            : lang === "es"
              ? `¡Tarjeta activada con éxito! Bono de bienvenida: ${localizedWelcomeText}`
              : `تم تفعيل بطاقة الكاش باك بنجاح وحصلت على ${localizedWelcomeText} كهدية ترحيبية!`
          : "تم تفعيل بطاقتك بنجاح وحصلت على أول ختم هدية!",
      },
      { status: 201 }
    );
    await setCustomerSessionCookie(
      res,
      normalizedPhone,
      req.headers.get("host")
    );
    return res;
  } catch (error: unknown) {
    console.error("Error in customer onboarding join API:", error);
    const msg = error instanceof Error ? error.message : "تعذر تسجيل العميل";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
