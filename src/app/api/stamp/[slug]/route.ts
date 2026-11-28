import { NextRequest, NextResponse } from "next/server";
import type { Customer, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  formatStamps,
  isValidMoroccanPhone,
  normalizeMoroccanPhone,
  roundStamps,
} from "@/lib/utils";
import {
  checkSelfStampRateLimit,
  normalizeSelfStampCooldownHours,
  recordSelfStampFailure,
  resetSelfStampRateLimit,
  timingSafeCompare,
  verifyDailyStampCode,
} from "@/lib/daily-stamp-code";
import { dispatchCustomerLockScreenPush } from "@/lib/push-dispatcher";
import { getLocalizedRewardName } from "@/lib/i18n/rewards";
import { Locale } from "@/lib/i18n/translations";
import { isPhysicalCounterVisit } from "@/lib/metrics";
import { formatBillingMonth, hasRadarAndReviewsFeature } from "@/lib/pricing";

export const dynamic = "force-dynamic";

type SelfStampErrorCode =
  | "CASHBACK_REQUIRES_CASHIER"
  | "REWARD_ALREADY_READY"
  | "COOLDOWN_ACTIVE"
  | "VALIDATION_ERROR";

class SelfStampBusinessError extends Error {
  public readonly code: SelfStampErrorCode;
  public readonly status: number;
  public readonly passSerial?: string;
  public readonly customerSnapshot?: {
    name: string;
    passSerial: string;
    stamps: number;
    stampsRequired: number;
  };

  constructor(
    code: SelfStampErrorCode,
    status: number,
    message: string,
    passSerial?: string,
    customerSnapshot?: {
      name: string;
      passSerial: string;
      stamps: number;
      stampsRequired: number;
    }
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.passSerial = passSerial;
    this.customerSnapshot = customerSnapshot;
  }
}

interface SelfStampMerchantContext {
  id: string;
  name: string;
  slug: string;
  stampsRequired: number;
  rewardName: string;
  currency: string;
  cashbackRate: number;
  welcomeCashback: number;
  referralBonus: number;
  vipVisitsThreshold: number;
  vipCashbackBonus: number;
  primaryColor: string;
  plan: string;
  autoReview: boolean;
  googleMapsUrl: string | null;
}

interface ReferrerPushPayload {
  updatedReferrer: Customer;
  title: string;
  body: string;
}

async function activateReferralInTx(
  tx: Prisma.TransactionClient,
  referredCustomer: { id: string; name: string; referredByCode: string | null },
  merchant: SelfStampMerchantContext,
  now: Date
): Promise<ReferrerPushPayload | null> {
  if (!referredCustomer.referredByCode) return null;

  const referrerMeta = await tx.customer.findFirst({
    where: {
      merchantId: merchant.id,
      memberCode: referredCustomer.referredByCode,
    },
    select: { id: true },
  });

  if (!referrerMeta || referrerMeta.id === referredCustomer.id) return null;

  await tx.$queryRaw`SELECT id FROM \`Customer\` WHERE id = ${referrerMeta.id} FOR UPDATE`;

  const referrer = await tx.customer.findUnique({
    where: { id: referrerMeta.id },
  });
  if (!referrer) return null;

  const currency = merchant.currency || "DH";
  const isReferrerCashback = referrer.loyaltyType === "CASHBACK";

  let refBonusDH = 0;
  if (isReferrerCashback) {
    if (merchant.welcomeCashback && merchant.welcomeCashback > 0) {
      refBonusDH = Number((merchant.welcomeCashback * 0.5).toFixed(2));
    } else if (merchant.referralBonus && merchant.referralBonus > 0) {
      refBonusDH = Number((merchant.referralBonus * 0.5).toFixed(2));
    } else {
      refBonusDH = 5;
    }
  }

  const referralStampBonus = 0.5;
  const maxRolloverCap = roundStamps((merchant.stampsRequired || 5) + 0.5);
  const referrerNextStamps = Math.min(
    maxRolloverCap,
    roundStamps((referrer.stamps || 0) + referralStampBonus)
  );

  const referrerTitle = merchant.name;
  const referrerBody = isReferrerCashback
    ? `🎉 قام صديقك ${referredCustomer.name} بزيارة المتجر وتفعيل بطاقته! تمت إضافة مكافأة الإحالة (+${refBonusDH} ${currency}) إلى رصيد الكاش باك الخاص بك.`
    : `🎉 قام صديقك ${referredCustomer.name} بزيارة المتجر وتفعيل بطاقته! تمت إضافة +0.5 ختم (نصف ختم) كمكافأة إحالة إلى بطاقتك (${formatStamps(referrerNextStamps)}/${merchant.stampsRequired}).`;

  if (isReferrerCashback) {
    const upd = await tx.customer.update({
      where: { id: referrer.id },
      data: {
        cashbackBalance: { increment: refBonusDH },
        totalCashbackEarned: { increment: refBonusDH },
        referralsCount: { increment: 1 },
      },
    });
    await tx.transaction.create({
      data: {
        merchantId: merchant.id,
        customerId: referrer.id,
        type: "CASHBACK_EARNED",
        cashbackDelta: refBonusDH,
        staffName: "النظام",
        note: `مكافأة إحالة وتفعيل صديقك (+50%): ${referredCustomer.name} 🎁 (+${refBonusDH} ${currency})`,
        createdAt: now,
      },
    });
    await tx.notification.create({
      data: {
        merchantId: merchant.id,
        customerId: referrer.id,
        type: "CASHBACK",
        title: referrerTitle,
        body: referrerBody,
        createdAt: now,
      },
    });
    return { updatedReferrer: upd, title: referrerTitle, body: referrerBody };
  }

  const upd = await tx.customer.update({
    where: { id: referrer.id },
    data: {
      stamps: referrerNextStamps,
      referralsCount: { increment: 1 },
    },
  });
  await tx.transaction.create({
    data: {
      merchantId: merchant.id,
      customerId: referrer.id,
      type: "STAMP_ADDED",
      stampsDelta: referralStampBonus,
      staffName: "النظام",
      note: `مكافأة زيارة وتفعيل صديقك (+0.5 ختم): ${referredCustomer.name} 🎁`,
      createdAt: now,
    },
  });
  await tx.notification.create({
    data: {
      merchantId: merchant.id,
      customerId: referrer.id,
      type: "STAMP",
      title: referrerTitle,
      body: referrerBody,
      createdAt: now,
    },
  });
  return { updatedReferrer: upd, title: referrerTitle, body: referrerBody };
}

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const body = (await req.json().catch(() => ({}))) as {
      token?: string;
      phone?: string;
      code?: string;
      lang?: string;
    };

    const lang: Locale =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const providedToken =
      typeof body.token === "string" ? body.token.trim() : "";
    const rawPhone = typeof body.phone === "string" ? body.phone.trim() : "";
    const rawCode = typeof body.code === "string" ? body.code.trim() : "";

    const merchant = await prisma.merchant.findUnique({
      where: { slug },
      select: {
        id: true,
        name: true,
        slug: true,
        isActive: true,
        stampMethod: true,
        selfStampToken: true,
        selfStampDailySalt: true,
        selfStampCooldownHours: true,
        stampsRequired: true,
        rewardName: true,
        currency: true,
        cashbackRate: true,
        welcomeCashback: true,
        referralBonus: true,
        vipVisitsThreshold: true,
        vipCashbackBonus: true,
        primaryColor: true,
        plan: true,
        autoReview: true,
        googleMapsUrl: true,
      },
    });

    if (
      !merchant ||
      !merchant.isActive ||
      merchant.stampMethod !== "CUSTOMER_QR" ||
      !merchant.selfStampToken ||
      !merchant.selfStampDailySalt ||
      !timingSafeCompare(providedToken, merchant.selfStampToken)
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

    const clientIp = getClientIp(req);
    const rateKeys = [
      `ip:${clientIp}:${merchant.id}`,
      `cust:${merchant.id}:${normalizedPhone}`,
    ];

    const rateCheck = checkSelfStampRateLimit(rateKeys);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error:
            lang === "fr"
              ? `Trop de tentatives incorrectes. Réessayez dans ${rateCheck.retryAfterMinutes} min.`
              : lang === "es"
                ? `Demasiados intentos fallidos. Inténtalo en ${rateCheck.retryAfterMinutes} min.`
                : `تم تجاوز الحد المسموح من المحاولات الخاطئة. يرجى المحاولة بعد ${rateCheck.retryAfterMinutes} دقيقة.`,
        },
        { status: 429 }
      );
    }

    const isCodeValid = verifyDailyStampCode(
      rawCode,
      merchant.id,
      merchant.selfStampDailySalt
    );

    if (!isCodeValid) {
      const failure = recordSelfStampFailure(rateKeys);
      const errorMsg = failure.locked
        ? lang === "fr"
          ? "Code incorrect. Limite de tentatives atteinte, veuillez patienter 15 minutes."
          : lang === "es"
            ? "Código incorrecto. Límite de intentos alcanzado, espera 15 minutos."
            : "الكود غير صحيح. تم إيقاف المحاولات مؤقتاً لمدة 15 دقيقة لحماية الحساب."
        : lang === "fr"
          ? `Code du jour incorrect (il reste ${failure.remainingAttempts} essai(s)). Demandez le code au caissier.`
          : lang === "es"
            ? `Código del día incorrecto (quedan ${failure.remainingAttempts} intento(s)). Pide el código en caja.`
            : `كود اليوم غير صحيح (متبقي ${failure.remainingAttempts} محاولات). تأكد من الكود الصحيح من الكاشير.`;

      return NextResponse.json(
        { error: errorMsg },
        { status: failure.locked ? 429 : 401 }
      );
    }

    resetSelfStampRateLimit(rateKeys);

    const existingCustomer = await prisma.customer.findUnique({
      where: {
        merchantId_phone: {
          merchantId: merchant.id,
          phone: normalizedPhone,
        },
      },
      select: { id: true },
    });

    if (!existingCustomer) {
      return NextResponse.json(
        {
          errorCode: "CUSTOMER_NOT_FOUND",
          message:
            lang === "fr"
              ? "Ce numéro n'est pas encore inscrit. Créez votre carte en 5 secondes puis demandez votre tampon !"
              : lang === "es"
                ? "Este número aún no está registrado. Crea tu tarjeta en 5 segundos y recibe tu sello."
                : "هذا الرقم غير مسجل بعد في المتجر. أنشئ بطاقتك في 5 ثوانٍ واحصل على ختمك!",
        },
        { status: 404 }
      );
    }

    const now = new Date();
    const billingMonth = formatBillingMonth(now);
    const cooldownHours = normalizeSelfStampCooldownHours(
      merchant.selfStampCooldownHours
    );
    const cooldownMs = cooldownHours * 60 * 60 * 1000;
    const canSendReview =
      Boolean(merchant.autoReview) && hasRadarAndReviewsFeature(merchant.plan);
    const localizedReward = getLocalizedRewardName(merchant.rewardName, lang);

    const txOutcome = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM \`Customer\` WHERE id = ${existingCustomer.id} FOR UPDATE`;

      const lockedCustomer = await tx.customer.findUnique({
        where: { id: existingCustomer.id },
      });

      if (!lockedCustomer) {
        throw new SelfStampBusinessError(
          "VALIDATION_ERROR",
          404,
          "لم يتم العثور على البطاقة."
        );
      }

      if (lockedCustomer.loyaltyType === "CASHBACK") {
        const cashbackMsg =
          lang === "fr"
            ? "Votre carte utilise le programme Cashback : présentez votre carte au caissier pour saisir le montant de votre facture."
            : lang === "es"
              ? "Tu tarjeta usa el programa Cashback: muestra tu tarjeta en caja para ingresar el monto de tu factura."
              : "بطاقتك تعمل بنظام الكاش باك — يرجى عرض البطاقة على الكاشير لإدخال مبلغ الفاتورة واحتساب الرصيد.";

        throw new SelfStampBusinessError(
          "CASHBACK_REQUIRES_CASHIER",
          400,
          cashbackMsg,
          lockedCustomer.passSerial
        );
      }

      const currentStamps = roundStamps(lockedCustomer.stamps || 0);
      if (currentStamps >= merchant.stampsRequired) {
        const rewardReadyMsg =
          lang === "fr"
            ? `🎉 Votre récompense (${localizedReward}) est déjà prête ! Présentez votre carte au caissier pour en profiter.`
            : lang === "es"
              ? `🎉 ¡Tu premio (${localizedReward}) ya está listo! Muestra tu tarjeta en caja para canjearlo.`
              : `🎉 مكافأتك (${merchant.rewardName}) مكتملة وجاهزة للاستلام بالفعل! اعرض بطاقتك على الكاشير لاستلام هديتك.`;

        throw new SelfStampBusinessError(
          "REWARD_ALREADY_READY",
          409,
          rewardReadyMsg,
          lockedCustomer.passSerial,
          {
            name: lockedCustomer.name,
            passSerial: lockedCustomer.passSerial,
            stamps: currentStamps,
            stampsRequired: merchant.stampsRequired,
          }
        );
      }

      const recentPhysicalTxs = await tx.transaction.findMany({
        where: {
          merchantId: merchant.id,
          customerId: lockedCustomer.id,
          type: { in: ["STAMP_ADDED", "CASHBACK_EARNED"] },
          staffName: { not: "النظام" },
        },
        select: {
          id: true,
          type: true,
          staffName: true,
          note: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 10,
      });

      const lastVisitTx = recentPhysicalTxs.find((row) =>
        isPhysicalCounterVisit(row)
      );

      if (lastVisitTx) {
        const diffMs = now.getTime() - new Date(lastVisitTx.createdAt).getTime();
        if (diffMs < cooldownMs) {
          const remainingMs = cooldownMs - diffMs;
          const remainingHours = Math.floor(remainingMs / (60 * 60 * 1000));
          const remainingMins = Math.max(
            1,
            Math.ceil((remainingMs % (60 * 60 * 1000)) / 60000)
          );

          const waitLabelAr =
            remainingHours > 0
              ? `${remainingHours} ساعة و ${remainingMins} دقيقة`
              : `${remainingMins} دقيقة`;
          const waitLabelLat =
            remainingHours > 0
              ? `${remainingHours}h ${remainingMins}min`
              : `${remainingMins} min`;

          const cooldownMsg =
            lang === "fr"
              ? `⏳ Vous avez déjà validé un tampon récemment. Prochain tampon disponible dans ${waitLabelLat}.`
              : lang === "es"
                ? `⏳ Ya registraste un sello recientemente. El próximo estará disponible en ${waitLabelLat}.`
                : `⏳ تم احتساب ختم زيارتك بالفعل. يمكنك إضافة ختم جديد بعد ${waitLabelAr}.`;

          throw new SelfStampBusinessError(
            "COOLDOWN_ACTIVE",
            429,
            cooldownMsg,
            lockedCustomer.passSerial
          );
        }
      }

      const isFirstActivation = lockedCustomer.isActivated === false;
      const isAlreadyVip = Boolean(lockedCustomer.isVip);
      const willBecomeVip =
        !isAlreadyVip &&
        lockedCustomer.totalVisits + 1 >= (merchant.vipVisitsThreshold || 10);
      const isVipCustomer = isAlreadyVip || willBecomeVip;

      const nextStamps = Math.min(
        merchant.stampsRequired,
        roundStamps(currentStamps + 1)
      );
      const isRewardUnlocked = nextStamps >= merchant.stampsRequired;
      const stampsLeft = Math.max(0, roundStamps(merchant.stampsRequired - nextStamps));

      const updatedCustomer = await tx.customer.update({
        where: { id: lockedCustomer.id },
        data: {
          stamps: nextStamps,
          totalVisits: { increment: 1 },
          isVip: isVipCustomer,
          isActivated: true,
          lastVisitAt: now,
        },
      });

      const transaction = await tx.transaction.create({
        data: {
          merchantId: merchant.id,
          customerId: lockedCustomer.id,
          type: "STAMP_ADDED",
          stampsDelta: 1,
          staffName: "ختم ذاتي (QR)",
          note: isFirstActivation
            ? "تفعيل البطاقة واستلام أول ختم عبر كود اليوم ☕️🎁"
            : "ختم زيارة جديد عبر QR الكاشير ☕️",
          createdAt: now,
        },
      });

      const notification = await tx.notification.create({
        data: {
          merchantId: merchant.id,
          customerId: lockedCustomer.id,
          type: isRewardUnlocked ? "REWARD" : "STAMP",
          title: merchant.name,
          body: isFirstActivation
            ? isRewardUnlocked
              ? `🎉 مبروك! تم تفعيل بطاقتك واكتملت أختامك! مكافأة ${merchant.rewardName} جاهزة للاستلام.`
              : `🎉 أهلاً بك! تم تفعيل بطاقتك وإضافة خِتمك الأول! متبقي لديك ${formatStamps(stampsLeft)} أختام للحصول على ${merchant.rewardName}.`
            : isRewardUnlocked
              ? `🎉 مبروك! اكتملت أختامك! مكافأة ${merchant.rewardName} جاهزة للاستلام.`
              : `تمت إضافة ختم جديد! متبقي لديك ${formatStamps(stampsLeft)} أختام للحصول على ${merchant.rewardName}.`,
          createdAt: now,
        },
      });

      await tx.pointUsage.create({
        data: {
          merchantId: merchant.id,
          points: 1,
          source: "STAMP",
          billingMonth,
        },
      });

      if (willBecomeVip) {
        await tx.notification.create({
          data: {
            merchantId: merchant.id,
            customerId: lockedCustomer.id,
            type: "REWARD",
            title: "👑 ترقية لفئة VIP الذهبية!",
            body: `👑 تهانينا ${lockedCustomer.name}! لقد تمت ترقية بطاقتك إلى فئة VIP الذهبية مع مزايا ومكافآت مضاعفة!`,
            createdAt: new Date(now.getTime() + 500),
          },
        });
      }

      if (isRewardUnlocked && canSendReview) {
        await tx.notification.create({
          data: {
            merchantId: merchant.id,
            customerId: lockedCustomer.id,
            type: "REVIEW",
            title: `هل أعجبتك الخدمة في ${merchant.name}؟ ⭐`,
            body: "شاركنا تقييمك بـ 5 نجوم على Google Maps وساعد الآخرين على اكتشافنا!",
            actionUrl: merchant.googleMapsUrl || "https://maps.google.com",
            createdAt: new Date(now.getTime() + 1000),
          },
        });
      }

      const referrerPush =
        isFirstActivation && lockedCustomer.referredByCode
          ? await activateReferralInTx(tx, lockedCustomer, merchant, now)
          : null;

      return {
        updatedCustomer,
        transaction,
        notification,
        isFirstActivation,
        isRewardUnlocked,
        referrerPush,
      };
    });

    // Dispatch Apple Wallet, Google Wallet & Web Push notifications STRICTLY AFTER commit
    void dispatchCustomerLockScreenPush({
      customer: txOutcome.updatedCustomer,
      merchant,
      title: merchant.name,
      body: txOutcome.notification.body,
      tag: `stamp-${txOutcome.transaction.id}`,
      locale: lang,
    }).catch((err) => console.warn("[SelfStamp] Push dispatch error:", err));

    if (txOutcome.referrerPush) {
      const {
        updatedReferrer,
        title: refTitle,
        body: refBody,
      } = txOutcome.referrerPush;
      void dispatchCustomerLockScreenPush({
        customer: updatedReferrer,
        merchant,
        title: refTitle,
        body: refBody,
        tag: `referral-${updatedReferrer.id}`,
        locale: lang,
      }).catch((err) => console.warn("[SelfStamp] Referrer push error:", err));
    }

    const formattedStamps = formatStamps(txOutcome.updatedCustomer.stamps);
    const successMessage =
      lang === "fr"
        ? txOutcome.isRewardUnlocked
          ? `🎉 Félicitations ! Tous vos tampons sont complets (${formattedStamps}/${merchant.stampsRequired}) — votre récompense (${localizedReward}) est prête !`
          : `✅ Tampon ajouté avec succès (${formattedStamps}/${merchant.stampsRequired}) !`
        : lang === "es"
          ? txOutcome.isRewardUnlocked
            ? `🎉 ¡Felicidades! Completaste todos tus sellos (${formattedStamps}/${merchant.stampsRequired}) — ¡tu premio (${localizedReward}) está listo!`
            : `✅ ¡Sello añadido con éxito (${formattedStamps}/${merchant.stampsRequired})!`
          : txOutcome.isRewardUnlocked
            ? `🎉 مبروك! اكتملت جميع أختامك (${formattedStamps}/${merchant.stampsRequired}) ومكافأة "${merchant.rewardName}" جاهزة للاستلام عند الكاشير!`
            : `✅ تم إضافة ختم زيارتك بنجاح (${formattedStamps}/${merchant.stampsRequired})!`;

    return NextResponse.json({
      success: true,
      isRewardUnlocked: txOutcome.isRewardUnlocked,
      isFirstActivation: txOutcome.isFirstActivation,
      message: successMessage,
      customer: {
        name: txOutcome.updatedCustomer.name,
        passSerial: txOutcome.updatedCustomer.passSerial,
        stamps: txOutcome.updatedCustomer.stamps,
        stampsRequired: merchant.stampsRequired,
      },
    });
  } catch (error: unknown) {
    if (error instanceof SelfStampBusinessError) {
      return NextResponse.json(
        {
          errorCode: error.code,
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
