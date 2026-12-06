import { NextRequest } from "next/server";
import type { Customer, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { formatStamps, roundStamps } from "@/lib/utils";
import {
  checkSelfStampRateLimit,
  normalizeSelfStampCooldownHours,
  recordSelfStampFailure,
  resetSelfStampRateLimit,
  verifyDailyStampCode,
} from "@/lib/daily-stamp-code";
import { dispatchCustomerLockScreenPush } from "@/lib/push-dispatcher";
import { getLocalizedRewardName } from "@/lib/i18n/rewards";
import { Locale } from "@/lib/i18n/translations";
import { isPhysicalCounterVisit } from "@/lib/metrics";
import { formatBillingMonth, hasRadarAndReviewsFeature } from "@/lib/pricing";
import { formatCashbackBalance } from "@/lib/cashback";
import { isMerchantBillingLocked } from "@/lib/billing";

export type SelfStampErrorCode =
  | "RATE_LIMITED"
  | "INVALID_DAILY_CODE"
  | "CUSTOMER_NOT_FOUND"
  | "CASHBACK_REQUIRES_CASHIER"
  | "REWARD_ALREADY_READY"
  | "COOLDOWN_ACTIVE"
  | "VALIDATION_ERROR";

export interface SelfStampCustomerSnapshot {
  name: string;
  passSerial: string;
  stamps: number;
  stampsRequired: number;
}

export class SelfStampBusinessError extends Error {
  public readonly code: SelfStampErrorCode;
  public readonly status: number;
  public readonly passSerial?: string;
  public readonly customerSnapshot?: SelfStampCustomerSnapshot;

  constructor(
    code: SelfStampErrorCode,
    status: number,
    message: string,
    passSerial?: string,
    customerSnapshot?: SelfStampCustomerSnapshot
  ) {
    super(message);
    this.code = code;
    this.status = status;
    this.passSerial = passSerial;
    this.customerSnapshot = customerSnapshot;
  }
}

export interface SelfStampMerchantContext {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
  stampMethod: string;
  selfStampToken: string | null;
  selfStampDailySalt: string | null;
  selfStampCooldownHours: number;
  stampsRequired: number;
  rewardName: string;
  currency: string;
  cashbackType: string;
  cashbackRate: number;
  welcomeCashback: number;
  pointsConversionPoints: number;
  pointsConversionAmount: number;
  referralBonus: number;
  vipVisitsThreshold: number;
  vipCashbackBonus: number;
  primaryColor: string;
  plan: string;
  autoReview: boolean;
  googleMapsUrl: string | null;
}

export const SELF_STAMP_MERCHANT_SELECT = {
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
  cashbackType: true,
  cashbackRate: true,
  welcomeCashback: true,
  pointsConversionPoints: true,
  pointsConversionAmount: true,
  referralBonus: true,
  vipVisitsThreshold: true,
  vipCashbackBonus: true,
  primaryColor: true,
  plan: true,
  autoReview: true,
  googleMapsUrl: true,
} as const;

interface ReferrerPushPayload {
  updatedReferrer: Customer;
  title: string;
  body: string;
}

export function getRequestClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

async function activateReferralInTx(
  tx: Prisma.TransactionClient,
  referredCustomer: {
    id: string;
    name: string;
    phone: string;
    referredByCode: string | null;
  },
  merchant: SelfStampMerchantContext,
  now: Date
): Promise<ReferrerPushPayload | null> {
  let referrerMeta: { id: string; memberCode: string } | null = null;

  if (referredCustomer.referredByCode) {
    referrerMeta = await tx.customer.findFirst({
      where: {
        merchantId: merchant.id,
        memberCode: referredCustomer.referredByCode,
      },
      select: { id: true, memberCode: true },
    });
  } else {
    const identity = await tx.customerIdentity.findUnique({
      where: { phone: referredCustomer.phone },
      select: { referredByPhone: true },
    });
    if (identity?.referredByPhone && identity.referredByPhone !== referredCustomer.phone) {
      referrerMeta = await tx.customer.findUnique({
        where: {
          merchantId_phone: {
            merchantId: merchant.id,
            phone: identity.referredByPhone,
          },
        },
        select: { id: true, memberCode: true },
      });
      if (referrerMeta) {
        await tx.customer.update({
          where: { id: referredCustomer.id },
          data: { referredByCode: referrerMeta.memberCode },
        });
      }
    }
  }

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
    if (merchant.referralBonus && merchant.referralBonus > 0) {
      refBonusDH = Number(merchant.referralBonus);
    } else if (merchant.welcomeCashback && merchant.welcomeCashback > 0) {
      refBonusDH = Number((Number(merchant.welcomeCashback) * 0.5).toFixed(2));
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

  const refDisplayAr = formatCashbackBalance(
    refBonusDH,
    merchant.cashbackType,
    currency,
    "ar"
  );
  const referrerTitle = merchant.name;
  const referrerBody = isReferrerCashback
    ? `🎉 قام صديقك ${referredCustomer.name} بزيارة المتجر وتفعيل بطاقته! تمت إضافة مكافأة الإحالة (+${refDisplayAr}) إلى رصيدك.`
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
        note: `مكافأة إحالة وتفعيل صديقك (+50%): ${referredCustomer.name} 🎁 (+${refDisplayAr})`,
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

export interface ExecuteSelfStampParams {
  merchant: SelfStampMerchantContext;
  clientIp: string;
  rawCode: string;
  lang: Locale;
  target:
    | { kind: "PHONE"; normalizedPhone: string }
    | { kind: "CUSTOMER_ID"; customerId: string };
  staffLabel?: string;
}

export interface ExecuteSelfStampResult {
  success: true;
  isRewardUnlocked: boolean;
  isFirstActivation: boolean;
  message: string;
  customer: {
    id: string;
    name: string;
    passSerial: string;
    stamps: number;
    stampsRequired: number;
    totalVisits: number;
    isVip: boolean;
    isActivated: boolean;
    lastVisitAt: string;
  };
  transaction: {
    id: string;
    type: string;
    stampsDelta: number;
    billAmount: number | null;
    cashbackDelta: number | null;
    note: string | null;
    createdAt: string;
  };
}

/**
 * Shared atomic self-stamp processor for /api/stamp/[slug] and /api/pass/[serial]/self-stamp.
 * Enforces sliding-window rate limits, Morocco daily code verification, FOR UPDATE cooldown locks,
 * PointUsage accounting, referral activation, and post-commit push notifications.
 */
export async function executeCustomerSelfStamp(
  params: ExecuteSelfStampParams
): Promise<ExecuteSelfStampResult> {
  const { merchant, clientIp, rawCode, lang, target, staffLabel } = params;

  if (await isMerchantBillingLocked(merchant.id)) {
    throw new SelfStampBusinessError(
      "VALIDATION_ERROR",
      403,
      lang === "fr"
        ? "Le service est temporairement suspendu chez ce commerce."
        : lang === "es"
          ? "El servicio está temporalmente suspendido en este comercio."
          : "الخدمة متوقفة مؤقتاً لدى المتجر."
    );
  }

  if (!merchant.selfStampDailySalt) {
    throw new SelfStampBusinessError(
      "VALIDATION_ERROR",
      403,
      lang === "fr"
        ? "Le code quotidien n'est pas configuré pour cette boutique."
        : lang === "es"
          ? "El código diario no está configurado para esta tienda."
          : "كود الختم الذاتي غير مهيأ لهذا المتجر."
    );
  }

  const targetRateKey =
    target.kind === "PHONE"
      ? `cust:${merchant.id}:${target.normalizedPhone}`
      : `cid:${merchant.id}:${target.customerId}`;

  const rateKeys = [`ip:${clientIp}:${merchant.id}`, targetRateKey];

  const rateCheck = checkSelfStampRateLimit(rateKeys);
  if (!rateCheck.allowed) {
    const rateMsg =
      lang === "fr"
        ? `Trop de tentatives incorrectes. Réessayez dans ${rateCheck.retryAfterMinutes} min.`
        : lang === "es"
          ? `Demasiados intentos fallidos. Inténtalo en ${rateCheck.retryAfterMinutes} min.`
          : `تم تجاوز الحد المسموح من المحاولات الخاطئة. يرجى المحاولة بعد ${rateCheck.retryAfterMinutes} دقيقة.`;
    throw new SelfStampBusinessError("RATE_LIMITED", 429, rateMsg);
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

    throw new SelfStampBusinessError(
      "INVALID_DAILY_CODE",
      failure.locked ? 429 : 401,
      errorMsg
    );
  }

  resetSelfStampRateLimit(rateKeys);

  let resolvedCustomerId: string | null =
    target.kind === "CUSTOMER_ID" ? target.customerId : null;

  if (target.kind === "PHONE") {
    const existingCustomer = await prisma.customer.findUnique({
      where: {
        merchantId_phone: {
          merchantId: merchant.id,
          phone: target.normalizedPhone,
        },
      },
      select: { id: true },
    });
    resolvedCustomerId = existingCustomer?.id ?? null;
  }

  if (!resolvedCustomerId) {
    const notFoundMsg =
      lang === "fr"
        ? "Ce numéro n'est pas encore inscrit. Créez votre carte en 5 secondes puis demandez votre tampon !"
        : lang === "es"
          ? "Este número aún no está registrado. Crea tu tarjeta en 5 segundos y recibe tu sello."
          : "هذا الرقم غير مسجل بعد في المتجر. أنشئ بطاقتك في 5 ثوانٍ واحصل على ختمك!";
    throw new SelfStampBusinessError("CUSTOMER_NOT_FOUND", 404, notFoundMsg);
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
    await tx.$queryRaw`SELECT id FROM \`Customer\` WHERE id = ${resolvedCustomerId} FOR UPDATE`;

    const lockedCustomer = await tx.customer.findUnique({
      where: { id: resolvedCustomerId },
    });

    if (!lockedCustomer || lockedCustomer.merchantId !== merchant.id) {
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

    const effectiveStaffName = staffLabel || "ختم ذاتي (QR)";
    const transaction = await tx.transaction.create({
      data: {
        merchantId: merchant.id,
        customerId: lockedCustomer.id,
        type: "STAMP_ADDED",
        stampsDelta: 1,
        staffName: effectiveStaffName,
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

    const referrerPush = isFirstActivation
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

  return {
    success: true,
    isRewardUnlocked: txOutcome.isRewardUnlocked,
    isFirstActivation: txOutcome.isFirstActivation,
    message: successMessage,
    customer: {
      id: txOutcome.updatedCustomer.id,
      name: txOutcome.updatedCustomer.name,
      passSerial: txOutcome.updatedCustomer.passSerial,
      stamps: txOutcome.updatedCustomer.stamps,
      stampsRequired: merchant.stampsRequired,
      totalVisits: txOutcome.updatedCustomer.totalVisits,
      isVip: txOutcome.updatedCustomer.isVip,
      isActivated: txOutcome.updatedCustomer.isActivated,
      lastVisitAt: txOutcome.updatedCustomer.lastVisitAt.toISOString(),
    },
    transaction: {
      id: txOutcome.transaction.id,
      type: txOutcome.transaction.type,
      stampsDelta: txOutcome.transaction.stampsDelta,
      billAmount: txOutcome.transaction.billAmount,
      cashbackDelta: txOutcome.transaction.cashbackDelta,
      note: txOutcome.transaction.note,
      createdAt: txOutcome.transaction.createdAt.toISOString(),
    },
  };
}
