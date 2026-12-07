import crypto from "crypto";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ensureRuntimeEnvLoaded } from "@/lib/runtime-env";
import {
  CUSTOMER_COOKIE_NAME,
  CustomerSessionPayload,
  buildCustomerCookieOptions,
  createCustomerSessionToken,
  verifyCustomerSessionToken,
} from "@/lib/customer-session-token";

export {
  CUSTOMER_COOKIE_NAME,
  buildCustomerCookieOptions,
  createCustomerSessionToken,
  verifyCustomerSessionToken,
  type CustomerSessionPayload,
};

const REFERRAL_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function generateRandomReferralCode(length: number = 6): string {
  const bytes = crypto.randomBytes(length);
  let out = "WL";
  for (let i = 0; i < length - 2; i += 1) {
    out += REFERRAL_ALPHABET[bytes[i] % REFERRAL_ALPHABET.length];
  }
  return out;
}

/**
 * Generates a unique CustomerIdentity referralCode (e.g., WL7K9M).
 */
export async function generateUniqueIdentityReferralCode(): Promise<string> {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const code = generateRandomReferralCode(attempt < 8 ? 6 : 8);
    const existing = await prisma.customerIdentity.findUnique({
      where: { referralCode: code },
      select: { id: true },
    });
    if (!existing) {
      return code;
    }
  }
  return `WL${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

/**
 * Generates a unique 4-digit customer memberCode per merchant without collisions.
 */
export async function generateUniqueMemberCode(
  merchantId: string,
  txClient: typeof prisma | Parameters<Parameters<typeof prisma.$transaction>[0]>[0] = prisma
): Promise<string> {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const num = crypto.randomInt(1000, 10000).toString();
    const taken = await txClient.customer.findFirst({
      where: { merchantId, memberCode: num },
      select: { id: true },
    });
    if (!taken) {
      return num;
    }
  }
  return `${crypto.randomInt(10000, 99999)}`;
}

/**
 * Sets the signed HttpOnly customer wallet cookie on a NextResponse.
 */
export async function setCustomerSessionCookie(
  res: NextResponse,
  phone: string,
  hostHeader?: string | null
): Promise<NextResponse> {
  ensureRuntimeEnvLoaded();
  const token = await createCustomerSessionToken(phone);
  const opts = buildCustomerCookieOptions(hostHeader);
  res.cookies.set(opts.name, token, opts);
  return res;
}

/**
 * Reads & verifies customer session from Next.js Server Component cookies().
 */
export async function readCustomerSessionFromCookies(): Promise<CustomerSessionPayload | null> {
  ensureRuntimeEnvLoaded();
  try {
    const cookieStore = await cookies();
    const raw = cookieStore.get(CUSTOMER_COOKIE_NAME)?.value;
    return await verifyCustomerSessionToken(raw);
  } catch {
    return null;
  }
}

/**
 * Reads & verifies customer session from an incoming NextRequest.
 */
export async function readCustomerSessionFromRequest(
  req: NextRequest
): Promise<CustomerSessionPayload | null> {
  ensureRuntimeEnvLoaded();
  const raw = req.cookies.get(CUSTOMER_COOKIE_NAME)?.value;
  return await verifyCustomerSessionToken(raw);
}

/**
 * Ensures a persistent CustomerIdentity record exists for the customer phone.
 * Preserves existing non-empty name and never overwrites referredByPhone once set.
 */
export async function ensureCustomerIdentity(params: {
  phone: string;
  name?: string | null;
  referredByPhone?: string | null;
  defaultPassSerial?: string | null;
}) {
  const cleanPhone = params.phone.trim();
  const cleanName = (params.name || "").trim();
  const cleanReferredBy =
    params.referredByPhone && params.referredByPhone.trim() !== cleanPhone
      ? params.referredByPhone.trim()
      : null;

  const existing = await prisma.customerIdentity.findUnique({
    where: { phone: cleanPhone },
  });

  if (existing) {
    const updates: {
      name?: string;
      referredByPhone?: string;
      defaultPassSerial?: string;
    } = {};

    if (
      cleanName &&
      (!existing.name || existing.name === "زبون" || existing.name === "Customer")
    ) {
      updates.name = cleanName;
    }
    if (!existing.referredByPhone && cleanReferredBy) {
      updates.referredByPhone = cleanReferredBy;
    }
    if (!existing.defaultPassSerial && params.defaultPassSerial) {
      updates.defaultPassSerial = params.defaultPassSerial;
    }

    if (Object.keys(updates).length > 0) {
      return await prisma.customerIdentity.update({
        where: { id: existing.id },
        data: updates,
      });
    }
    return existing;
  }

  const referralCode = await generateUniqueIdentityReferralCode();
  try {
    return await prisma.customerIdentity.create({
      data: {
        phone: cleanPhone,
        name: cleanName || "زبون",
        referralCode,
        referredByPhone: cleanReferredBy,
        defaultPassSerial: params.defaultPassSerial ?? null,
      },
    });
  } catch {
    // Handle concurrent creation race safely
    const retry = await prisma.customerIdentity.findUnique({
      where: { phone: cleanPhone },
    });
    if (retry) {
      return retry;
    }
    throw new Error("Failed to initialize customer identity");
  }
}

/**
 * Resolves universal referral details for a phone joining a specific merchant.
 */
export async function resolveIdentityReferralForMerchant(
  phone: string,
  merchantId: string
): Promise<{
  referrerPhone: string | null;
  referrerMemberCode: string | null;
  referrerLoyaltyType: "STAMPS" | "CASHBACK" | null;
}> {
  const identity = await prisma.customerIdentity.findUnique({
    where: { phone },
    select: { referredByPhone: true },
  });

  if (!identity?.referredByPhone || identity.referredByPhone === phone) {
    return {
      referrerPhone: null,
      referrerMemberCode: null,
      referrerLoyaltyType: null,
    };
  }

  const referrerCard = await prisma.customer.findUnique({
    where: {
      merchantId_phone: {
        merchantId,
        phone: identity.referredByPhone,
      },
    },
    select: {
      memberCode: true,
      loyaltyType: true,
    },
  });

  const loyaltyType =
    referrerCard?.loyaltyType === "CASHBACK"
      ? "CASHBACK"
      : referrerCard?.loyaltyType === "STAMPS"
        ? "STAMPS"
        : null;

  return {
    referrerPhone: identity.referredByPhone,
    referrerMemberCode: referrerCard?.memberCode ?? null,
    referrerLoyaltyType: loyaltyType,
  };
}

export interface WalletCardEntry {
  customer: {
    id: string;
    name: string;
    phone: string;
    memberCode: string;
    passSerial: string;
    loyaltyType: "STAMPS" | "CASHBACK";
    stamps: number;
    cashbackBalance: number;
    totalCashbackEarned: number;
    totalSpent: number;
    totalVisits: number;
    rewardsRedeemed: number;
    isVip: boolean;
    isActivated: boolean;
    referredByCode: string | null;
    referralsCount: number;
    hasClaimedReviewReward: boolean;
    lastVisitAt: string;
    walletType: string;
    pushSubscription: string | null;
    failedPinAttempts: number;
    pinLockedUntil: string | null;
    createdAt: string;
  };
  merchant: {
    id: string;
    name: string;
    slug: string;
    niche: string;
    city: string;
    logoIcon: string;
    phone: string | null;
    primaryColor: string;
    bgGradient: string;
    stampsRequired: number;
    rewardName: string;
    customerPrefix: string;
    loyaltyMode: string;
    cashbackType: string;
    cashbackRate: number;
    welcomeCashback: number;
    minCashbackRedeem: number;
    pointsConversionPoints: number;
    pointsConversionAmount: number;
    currency: string;
    latitude: number | null;
    longitude: number | null;
    radarMessage: string;
    googleMapsUrl: string | null;
    vipVisitsThreshold: number;
    vipCashbackBonus: number;
    referralBonus: number;
    radarZones: string;
    menuUrl: string | null;
    instagramUrl: string | null;
    facebookUrl: string | null;
    tiktokUrl: string | null;
    whatsappUrl: string | null;
    termsText: string;
    plan: string;
    autoReview: boolean;
    autoRadar: boolean;
    autoWinback: boolean;
    stampMethod: string;
    selfStampCooldownHours: number;
  };
  transactions: Array<{
    id: string;
    type: string;
    stampsDelta: number;
    billAmount: number | null;
    cashbackDelta: number | null;
    note: string | null;
    createdAt: string;
  }>;
  latestCampaign: {
    id: string;
    title: string;
    message: string;
    createdAt: string;
  } | null;
  notifications: Array<{
    id: string;
    customerId: string | null;
    type: string;
    title: string;
    body: string;
    actionUrl: string | null;
    isRead: boolean;
    createdAt: string;
  }>;
}

export interface CustomerWalletPayload {
  identity: {
    id: string;
    phone: string;
    name: string;
    referralCode: string;
    referredByPhone: string | null;
    defaultPassSerial: string | null;
  };
  cards: WalletCardEntry[];
}

/**
 * Loads the authenticated customer's identity + all active loyalty cards across stores.
 */
export async function loadCustomerWalletPayload(
  phone: string,
  options?: { ensureForExistingCards?: boolean }
): Promise<CustomerWalletPayload | null> {
  const cleanPhone = phone.trim();

  const [existingIdentity, customers] = await Promise.all([
    prisma.customerIdentity.findUnique({ where: { phone: cleanPhone } }),
    prisma.customer.findMany({
      where: { phone: cleanPhone },
      orderBy: [{ lastVisitAt: "desc" }, { createdAt: "desc" }],
      include: {
        merchant: {
          select: {
            id: true,
            name: true,
            slug: true,
            niche: true,
            city: true,
            logoIcon: true,
            phone: true,
            primaryColor: true,
            bgGradient: true,
            stampsRequired: true,
            rewardName: true,
            customerPrefix: true,
            loyaltyMode: true,
            cashbackType: true,
            cashbackRate: true,
            welcomeCashback: true,
            minCashbackRedeem: true,
            pointsConversionPoints: true,
            pointsConversionAmount: true,
            currency: true,
            latitude: true,
            longitude: true,
            radarMessage: true,
            googleMapsUrl: true,
            vipVisitsThreshold: true,
            vipCashbackBonus: true,
            referralBonus: true,
            radarZones: true,
            menuUrl: true,
            instagramUrl: true,
            facebookUrl: true,
            tiktokUrl: true,
            whatsappUrl: true,
            termsText: true,
            plan: true,
            autoReview: true,
            autoRadar: true,
            autoWinback: true,
            stampMethod: true,
            selfStampCooldownHours: true,
          },
        },
        transactions: {
          orderBy: { createdAt: "desc" },
          take: 25,
          select: {
            id: true,
            type: true,
            stampsDelta: true,
            billAmount: true,
            cashbackDelta: true,
            note: true,
            createdAt: true,
          },
        },
        notifications: {
          orderBy: { createdAt: "desc" },
          take: 20,
          select: {
            id: true,
            customerId: true,
            type: true,
            title: true,
            body: true,
            actionUrl: true,
            isRead: true,
            createdAt: true,
          },
        },
      },
    }),
  ]);

  let identity = existingIdentity;
  if (!identity) {
    if (customers.length === 0 && !options?.ensureForExistingCards) {
      return null;
    }
    identity = await ensureCustomerIdentity({
      phone: cleanPhone,
      name: customers[0]?.name || "زبون",
      defaultPassSerial: customers[0]?.passSerial || null,
    });
  }

  // Batched O(1) query replacing per-merchant N+1 findFirst calls
  const uniqueMerchantIds = Array.from(new Set(customers.map((c) => c.merchantId)));
  const recentCampaigns =
    uniqueMerchantIds.length > 0
      ? await prisma.campaign.findMany({
          where: { merchantId: { in: uniqueMerchantIds } },
          orderBy: { createdAt: "desc" },
          take: Math.min(200, uniqueMerchantIds.length * 5),
          select: {
            id: true,
            merchantId: true,
            title: true,
            message: true,
            createdAt: true,
          },
        })
      : [];

  const campaignByMerchant = new Map<
    string,
    { id: string; title: string; message: string; createdAt: string }
  >();
  for (const camp of recentCampaigns) {
    if (!campaignByMerchant.has(camp.merchantId)) {
      campaignByMerchant.set(camp.merchantId, {
        id: camp.id,
        title: camp.title,
        message: camp.message,
        createdAt: camp.createdAt.toISOString(),
      });
    }
  }

  const validDefaultSerial =
    identity.defaultPassSerial &&
    customers.some((c) => c.passSerial === identity.defaultPassSerial)
      ? identity.defaultPassSerial
      : customers[0]?.passSerial ?? null;

  const cards: WalletCardEntry[] = customers.map((c) => ({
    customer: {
      id: c.id,
      name: c.name,
      phone: c.phone,
      memberCode: c.memberCode,
      passSerial: c.passSerial,
      loyaltyType: c.loyaltyType === "CASHBACK" ? "CASHBACK" : "STAMPS",
      stamps: c.stamps,
      cashbackBalance: c.cashbackBalance,
      totalCashbackEarned: c.totalCashbackEarned,
      totalSpent: c.totalSpent,
      totalVisits: c.totalVisits,
      rewardsRedeemed: c.rewardsRedeemed,
      isVip: c.isVip,
      isActivated: c.isActivated,
      referredByCode: c.referredByCode,
      referralsCount: c.referralsCount,
      hasClaimedReviewReward: c.hasClaimedReviewReward,
      lastVisitAt: c.lastVisitAt.toISOString(),
      walletType: c.walletType,
      pushSubscription: c.pushSubscription,
      failedPinAttempts: c.failedPinAttempts,
      pinLockedUntil: c.pinLockedUntil ? c.pinLockedUntil.toISOString() : null,
      createdAt: c.createdAt.toISOString(),
    },
    merchant: c.merchant,
    transactions: c.transactions.map((t) => ({
      ...t,
      createdAt: t.createdAt.toISOString(),
    })),
    latestCampaign: campaignByMerchant.get(c.merchantId) ?? null,
    notifications: c.notifications.map((n) => ({
      ...n,
      createdAt: n.createdAt.toISOString(),
    })),
  }));

  return {
    identity: {
      id: identity.id,
      phone: identity.phone,
      name: identity.name,
      referralCode: identity.referralCode,
      referredByPhone: identity.referredByPhone,
      defaultPassSerial: validDefaultSerial,
    },
    cards,
  };
}
