import React from "react";
import { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { AlertCircle } from "lucide-react";
import prisma from "@/lib/prisma";
import { normalizeStampMethod } from "@/lib/daily-stamp-code";
import {
  loadCustomerWalletPayload,
  readCustomerSessionFromCookies,
} from "@/lib/customer-session";
import {
  isSupportedCustomerLocale,
  resolveDeviceLocaleFromString,
} from "@/lib/customer-locale";
import MultiStoreWalletShell from "@/components/MultiStoreWalletShell";

function maskPassPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length <= 4) return "••••";
  return `${digits.slice(0, 2)}••••••${digits.slice(-2)}`;
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  minimumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#EFEAE4",
};

interface PassPageProps {
  params: {
    serial: string;
  };
  searchParams?: {
    lang?: string;
  };
}

export async function generateMetadata({
  params,
}: PassPageProps): Promise<Metadata> {
  const { serial } = params;

  const customer = await prisma.customer.findUnique({
    where: { passSerial: serial },
    select: {
      name: true,
      memberCode: true,
      merchant: {
        select: { name: true, city: true, rewardName: true },
      },
    },
  });

  if (!customer) {
    return {
      title: "بطاقة الوفاء غير موجودة | Walink",
    };
  }

  return {
    title: `بطاقة ${customer.name} - ${customer.merchant.name} (${customer.merchant.city}) | Walink`,
    description: `بطاقة الوفاء الرقمية الخاصة بـ ${customer.name} في ${customer.merchant.name}. كود العضوية #${customer.memberCode}.`,
    manifest: `/api/pass/${serial}/manifest`,
    appleWebApp: {
      capable: true,
      title: customer.merchant.name,
      statusBarStyle: "black-translucent",
    },
  };
}

export default async function CustomerPassPage({
  params,
  searchParams,
}: PassPageProps) {
  const { serial } = params;
  const headerList = headers();
  const initialLocale = isSupportedCustomerLocale(searchParams?.lang)
    ? searchParams.lang
    : resolveDeviceLocaleFromString(headerList.get("accept-language"));

  const customer = await prisma.customer.findUnique({
    where: { passSerial: serial },
    include: {
      merchant: true,
      transactions: {
        orderBy: { createdAt: "desc" },
        take: 5,
      },
    },
  });

  if (!customer) {
    return (
      <div className="min-h-screen bg-[#EFEAE4] text-[#161514] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white p-8 rounded-3xl text-center space-y-4 border border-[#161514]/10 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-red-500/10 text-red-500 border border-red-500/20 mx-auto flex items-center justify-center">
            <AlertCircle className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold text-[#161514]">بطاقة الوفاء غير موجودة</h1>
          <p className="text-xs text-[#161514]/65 leading-relaxed">
            تعذر العثور على بطاقة الوفاء المطلوبة. تأكد من صحة الرابط أو قم بالتسجيل من جديد.
          </p>
        </div>
      </div>
    );
  }

  // Fetch latest campaign & customer notifications in parallel
  const [latestCampaign, notifications] = await Promise.all([
    prisma.campaign.findFirst({
      where: {
        merchantId: customer.merchantId,
        createdAt: { gte: customer.createdAt },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.notification.findMany({
      where: {
        merchantId: customer.merchantId,
        OR: [
          { customerId: customer.id },
          { customerId: null, createdAt: { gte: customer.createdAt } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  // Serialize dates for Client Component
  const serializedCustomer = {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    memberCode: customer.memberCode,
    passSerial: customer.passSerial,
    loyaltyType: customer.loyaltyType === "CASHBACK" ? ("CASHBACK" as const) : ("STAMPS" as const),
    stamps: customer.stamps,
    cashbackBalance: customer.cashbackBalance,
    totalCashbackEarned: customer.totalCashbackEarned,
    totalSpent: customer.totalSpent,
    totalVisits: customer.totalVisits,
    rewardsRedeemed: customer.rewardsRedeemed,
    createdAt: customer.createdAt.toISOString(),
    lastVisitAt: customer.lastVisitAt.toISOString(),
    walletType: customer.walletType,
    pushSubscription: customer.pushSubscription,
    isActivated: customer.isActivated ?? true,
    referredByCode: customer.referredByCode,
    referralsCount: customer.referralsCount,
    hasClaimedReviewReward: customer.hasClaimedReviewReward ?? false,
  };

  const serializedMerchant = {
    id: customer.merchant.id,
    name: customer.merchant.name,
    slug: customer.merchant.slug,
    niche: customer.merchant.niche,
    city: customer.merchant.city,
    logoIcon: customer.merchant.logoIcon,
    primaryColor: customer.merchant.primaryColor,
    bgGradient: customer.merchant.bgGradient,
    stampsRequired: customer.merchant.stampsRequired,
    rewardName: customer.merchant.rewardName,
    customerPrefix: customer.merchant.customerPrefix,
    loyaltyMode: customer.merchant.loyaltyMode,
    cashbackType: customer.merchant.cashbackType === "POINTS" ? "POINTS" : "CURRENCY",
    cashbackRate: customer.merchant.cashbackRate,
    welcomeCashback: customer.merchant.welcomeCashback,
    minCashbackRedeem: customer.merchant.minCashbackRedeem,
    pointsConversionPoints: customer.merchant.pointsConversionPoints,
    pointsConversionAmount: customer.merchant.pointsConversionAmount,
    vipVisitsThreshold: customer.merchant.vipVisitsThreshold,
    vipCashbackBonus: customer.merchant.vipCashbackBonus,
    referralBonus: customer.merchant.referralBonus,
    currency: customer.merchant.currency,
    latitude: customer.merchant.latitude,
    longitude: customer.merchant.longitude,
    radarMessage: customer.merchant.radarMessage,
    googleMapsUrl: customer.merchant.googleMapsUrl,
    menuUrl: customer.merchant.menuUrl ?? null,
    instagramUrl: customer.merchant.instagramUrl ?? null,
    facebookUrl: customer.merchant.facebookUrl ?? null,
    tiktokUrl: customer.merchant.tiktokUrl ?? null,
    whatsappUrl: customer.merchant.whatsappUrl ?? null,
    termsText: customer.merchant.termsText ?? "",
    plan: customer.merchant.plan,
    autoReview: customer.merchant.autoReview,
    autoRadar: customer.merchant.autoRadar,
    autoWinback: customer.merchant.autoWinback,
    stampMethod: normalizeStampMethod(customer.merchant.stampMethod),
    selfStampCooldownHours: customer.merchant.selfStampCooldownHours,
  };

  const serializedTransactions = customer.transactions.map((tx) => ({
    id: tx.id,
    type: tx.type,
    stampsDelta: tx.stampsDelta,
    billAmount: tx.billAmount,
    cashbackDelta: tx.cashbackDelta,
    note: tx.note,
    createdAt: tx.createdAt.toISOString(),
  }));

  const serializedCampaign = latestCampaign
    ? {
        id: latestCampaign.id,
        title: latestCampaign.title,
        message: latestCampaign.message,
        createdAt: latestCampaign.createdAt.toISOString(),
      }
    : null;

  const serializedNotifications = notifications.map((n) => ({
    id: n.id,
    customerId: n.customerId ?? null,
    type: n.type,
    title: n.title,
    body: n.body,
    actionUrl: n.actionUrl,
    isRead: n.isRead,
    createdAt: n.createdAt.toISOString(),
  }));

  const session = await readCustomerSessionFromCookies();
  const hasMatchingSession = Boolean(session && session.phone === customer.phone);

  // Never load other stores' cards or mint a bootstrapToken when the caller has no valid session
  const wallet = hasMatchingSession
    ? await loadCustomerWalletPayload(customer.phone, {
        ensureForExistingCards: true,
      })
    : null;

  const mergedCards = (wallet?.cards ?? []).map((entry) =>
    entry.customer.passSerial === serial
      ? {
          ...entry,
          merchant: {
            ...entry.merchant,
            stampMethod: normalizeStampMethod(entry.merchant.stampMethod),
          },
          transactions: serializedTransactions,
          latestCampaign: serializedCampaign,
          notifications: serializedNotifications,
        }
      : {
          ...entry,
          merchant: {
            ...entry.merchant,
            stampMethod: normalizeStampMethod(entry.merchant.stampMethod),
          },
        }
  );

  // Single-card fallback strictly masks phone and omits pushSubscription for unauthenticated callers
  const singleCardFallback = [
    {
      customer: {
        ...serializedCustomer,
        phone: hasMatchingSession
          ? serializedCustomer.phone
          : maskPassPhone(serializedCustomer.phone),
        pushSubscription: hasMatchingSession
          ? serializedCustomer.pushSubscription
          : null,
        isVip: customer.isVip ?? false,
        failedPinAttempts: customer.failedPinAttempts ?? 0,
        pinLockedUntil: customer.pinLockedUntil
          ? customer.pinLockedUntil.toISOString()
          : null,
      },
      merchant: {
        ...serializedMerchant,
        phone: customer.merchant.phone ?? null,
        radarZones: customer.merchant.radarZones ?? "[]",
        menuUrl: customer.merchant.menuUrl ?? null,
        instagramUrl: customer.merchant.instagramUrl ?? null,
        facebookUrl: customer.merchant.facebookUrl ?? null,
        tiktokUrl: customer.merchant.tiktokUrl ?? null,
        whatsappUrl: customer.merchant.whatsappUrl ?? null,
        termsText: customer.merchant.termsText ?? "",
      },
      transactions: serializedTransactions,
      latestCampaign: serializedCampaign,
      notifications: serializedNotifications,
    },
  ];

  const finalCards =
    hasMatchingSession && mergedCards.length > 0
      ? mergedCards
      : singleCardFallback;

  return (
    <MultiStoreWalletShell
      initialIdentity={hasMatchingSession ? (wallet?.identity ?? null) : null}
      initialCards={finalCards}
      initialActiveSerial={serial}
      needsUnlock={false}
      needsBootstrap={false}
      bootstrapPassSerial={null}
      bootstrapToken={null}
      initialLocale={initialLocale}
    />
  );
}

