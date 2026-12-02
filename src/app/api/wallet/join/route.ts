import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  getCachedMerchantPublicBySlug,
  getCachedStandByCode,
} from "@/lib/cache";
import {
  WalletCardEntry,
  ensureCustomerIdentity,
  generateUniqueMemberCode,
  loadCustomerWalletPayload,
  readCustomerSessionFromRequest,
  resolveIdentityReferralForMerchant,
} from "@/lib/customer-session";

export const dynamic = "force-dynamic";

function isValidWebPushJson(val: string | null | undefined): boolean {
  if (!val || val === "browser-active") return false;
  try {
    const parsed: unknown = JSON.parse(val);
    if (typeof parsed !== "object" || parsed === null) {
      return false;
    }
    return typeof Reflect.get(parsed, "endpoint") === "string";
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session) {
      return NextResponse.json(
        { error: "انتهت الجلسة، يرجى إعادة فتح المحفظة" },
        { status: 401 }
      );
    }

    const body = (await req.json()) as {
      slug?: string;
      standCode?: string;
      loyaltyType?: string;
      lang?: string;
    };

    let targetSlug = typeof body.slug === "string" ? body.slug.trim() : "";

    if (!targetSlug && typeof body.standCode === "string" && body.standCode.trim()) {
      const stand = await getCachedStandByCode(body.standCode.trim());
      if (!stand || !stand.merchantSlug || !stand.merchantIsActive) {
        return NextResponse.json(
          { error: "رمز الكاونتر غير مرتبط بأي متجر نشط حالياً" },
          { status: 404 }
        );
      }
      targetSlug = stand.merchantSlug;
    }

    if (!targetSlug) {
      return NextResponse.json(
        { error: "معرف المتجر مطلوب" },
        { status: 400 }
      );
    }

    const merchant = await getCachedMerchantPublicBySlug(targetSlug);
    if (!merchant || !merchant.isActive) {
      return NextResponse.json(
        { error: "المتجر غير موجود أو غير مفعل حالياً" },
        { status: 404 }
      );
    }

    const existingCard = await prisma.customer.findUnique({
      where: {
        merchantId_phone: {
          merchantId: merchant.id,
          phone: session.phone,
        },
      },
      select: { id: true, passSerial: true },
    });

    if (existingCard) {
      const wallet = await loadCustomerWalletPayload(session.phone);
      const matched = wallet?.cards.find(
        (c) => c.customer.passSerial === existingCard.passSerial
      );
      return NextResponse.json({
        success: true,
        status: "already_exists",
        passSerial: existingCard.passSerial,
        card: matched ?? null,
      });
    }

    // Check loyalty choice requirement when store runs BOTH modes
    const [identity, siblingCards, referralInfo] = await Promise.all([
      ensureCustomerIdentity({ phone: session.phone }),
      prisma.customer.findMany({
        where: { phone: session.phone },
        select: {
          name: true,
          securityPin: true,
          pushSubscription: true,
        },
      }),
      resolveIdentityReferralForMerchant(session.phone, merchant.id),
    ]);

    let resolvedLoyaltyType: "STAMPS" | "CASHBACK" = "STAMPS";
    if (merchant.loyaltyMode === "CASHBACK") {
      resolvedLoyaltyType = "CASHBACK";
    } else if (merchant.loyaltyMode === "STAMPS") {
      resolvedLoyaltyType = "STAMPS";
    } else if (merchant.loyaltyMode === "BOTH") {
      if (referralInfo.referrerLoyaltyType) {
        // Safeguard #3: Match referrer's loyalty mode automatically on BOTH stores
        resolvedLoyaltyType = referralInfo.referrerLoyaltyType;
      } else if (body.loyaltyType === "STAMPS" || body.loyaltyType === "CASHBACK") {
        resolvedLoyaltyType = body.loyaltyType;
      } else {
        return NextResponse.json({
          success: true,
          status: "needs_loyalty_choice",
          merchant: {
            id: merchant.id,
            slug: merchant.slug,
            name: merchant.name,
            city: merchant.city,
            logoIcon: merchant.logoIcon,
            primaryColor: merchant.primaryColor,
            bgGradient: merchant.bgGradient,
            stampsRequired: merchant.stampsRequired,
            rewardName: merchant.rewardName,
            loyaltyMode: merchant.loyaltyMode,
            cashbackType: merchant.cashbackType,
            cashbackRate: merchant.cashbackRate,
            pointsConversionPoints: merchant.pointsConversionPoints,
            pointsConversionAmount: merchant.pointsConversionAmount,
            currency: merchant.currency,
          },
        });
      }
    }

    const inheritedPin =
      siblingCards.find((s) => /^\d{4}$/.test(String(s.securityPin || "")))
        ?.securityPin || crypto.randomInt(1000, 10000).toString();

    const inheritedPush =
      siblingCards.find((s) => isValidWebPushJson(s.pushSubscription))
        ?.pushSubscription ||
      siblingCards.find((s) => s.pushSubscription === "browser-active")
        ?.pushSubscription ||
      null;

    const customerName =
      (identity.name && identity.name !== "زبون" ? identity.name : null) ||
      siblingCards.find((s) => s.name && s.name !== "زبون")?.name ||
      "زبون";

    const lang =
      body.lang === "fr" || body.lang === "es" || body.lang === "ar"
        ? body.lang
        : "ar";

    const welcomeTitles = {
      ar: `مرحباً بك في ${merchant.name}`,
      fr: `Bienvenue chez ${merchant.name}`,
      es: `Bienvenido a ${merchant.name}`,
    };
    const welcomeBodies = {
      ar: "تمت إضافة بطاقتك إلى محفظتك! قدّمها عند زيارتك الأولى لتفعيلها.",
      fr: "Votre carte a été ajoutée à votre portefeuille ! Présentez-la lors de votre première visite pour l'activer.",
      es: "¡Tu tarjeta se añadió a tu cartera! Preséntala en tu primera visita para activarla.",
    };

    const createdCustomer = await prisma.$transaction(async (tx) => {
      const memberCode = await generateUniqueMemberCode(merchant.id, tx);
      const passSerial = crypto.randomUUID();

      const customer = await tx.customer.create({
        data: {
          merchantId: merchant.id,
          name: customerName,
          phone: session.phone,
          memberCode,
          passSerial,
          loyaltyType: resolvedLoyaltyType,
          stamps: 0,
          cashbackBalance: 0,
          totalCashbackEarned: 0,
          totalSpent: 0,
          totalVisits: 0,
          isActivated: false,
          referredByCode: referralInfo.referrerMemberCode,
          walletType: "WEBPASS",
          pushSubscription: inheritedPush,
          securityPin: inheritedPin,
        },
      });

      await tx.transaction.create({
        data: {
          customerId: customer.id,
          merchantId: merchant.id,
          type: "CARD_CREATED",
          stampsDelta: 0,
          cashbackDelta: 0,
          staffName: "النظام",
          note: "إضافة سريعة من محفظة العميل الموحدة (بانتظار التفعيل عند أول زيارة)",
        },
      });

      await tx.notification.create({
        data: {
          customerId: customer.id,
          merchantId: merchant.id,
          type: "WELCOME",
          title: welcomeTitles[lang],
          body: welcomeBodies[lang],
        },
      });

      return customer;
    });

    if (!identity.defaultPassSerial) {
      await prisma.customerIdentity.update({
        where: { id: identity.id },
        data: { defaultPassSerial: createdCustomer.passSerial },
      });
    }

    const wallet = await loadCustomerWalletPayload(session.phone);
    const createdEntry: WalletCardEntry | undefined = wallet?.cards.find(
      (c) => c.customer.passSerial === createdCustomer.passSerial
    );

    return NextResponse.json({
      success: true,
      status: "created",
      passSerial: createdCustomer.passSerial,
      card: createdEntry ?? null,
    });
  } catch (error) {
    console.error("Wallet join POST error:", error);
    return NextResponse.json(
      { error: "تعذر إضافة بطاقة المتجر حالياً" },
      { status: 500 }
    );
  }
}
