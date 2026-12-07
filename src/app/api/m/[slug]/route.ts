import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  buildBillingLockedResponse,
  isMerchantBillingLocked,
} from "@/lib/billing";
import { getStoreSessionFromCookies } from "@/lib/auth";
import {
  filterBranchesForSession,
  resolveEffectiveBranches,
} from "@/lib/branches";
import {
  computeMerchantMetrics,
  scopeMetricsToBranch,
} from "@/lib/metrics";
import { formatBillingMonth } from "@/lib/pricing";
import {
  computeDailyStampCode,
  ensureMerchantDailySalt,
  formatMoroccoDateLabel,
  getMoroccoDateKey,
  getUpcomingDailyCodes,
  normalizeSelfStampCooldownHours,
  normalizeStampMethod,
} from "@/lib/daily-stamp-code";
import { getSelfStampUrl } from "@/lib/urls";

export async function GET(
  req: NextRequest,
  { params }: { params: { slug: string } }
) {
  try {
    const { slug } = params;
    const session = await getStoreSessionFromCookies(req.cookies, slug);

    if (!session) {
      return NextResponse.json(
        { error: "غير مصرح بالوصول، يرجى تسجيل الدخول برمز PIN" },
        { status: 401 }
      );
    }

    const merchant = await prisma.merchant.findUnique({
      where: { slug },
      include: {
        customers: {
          orderBy: { lastVisitAt: "desc" },
          select: {
            id: true,
            merchantId: true,
            name: true,
            phone: true,
            birthday: true,
            passSerial: true,
            memberCode: true,
            stamps: true,
            loyaltyType: true,
            cashbackBalance: true,
            totalCashbackEarned: true,
            totalSpent: true,
            totalVisits: true,
            rewardsRedeemed: true,
            isVip: true,
            isActivated: true,
            referredByCode: true,
            referralsCount: true,
            hasClaimedReviewReward: true,
            lastVisitAt: true,
            walletType: true,
            failedPinAttempts: true,
            pinLockedUntil: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        transactions: {
          orderBy: { createdAt: "desc" },
          take: 25,
          include: {
            customer: {
              select: {
                id: true,
                name: true,
                phone: true,
                memberCode: true,
                passSerial: true,
              },
            },
          },
        },
        campaigns: {
          orderBy: { createdAt: "desc" },
          take: 10,
        },
      },
    });

    if (!merchant) {
      return NextResponse.json(
        { error: "المحل التجاري غير موجود" },
        { status: 404 }
      );
    }

    if (await isMerchantBillingLocked(merchant.id)) {
      return buildBillingLockedResponse(slug);
    }

    const now = new Date();
    const effectiveBranches = resolveEffectiveBranches(merchant);
    const { branches: scopedBranches, matchedBranch } = filterBranchesForSession(
      effectiveBranches,
      session
    );

    const currentBillingMonth = formatBillingMonth(now);
    const [allTransactionsForMetrics, pointAgg] = await Promise.all([
      prisma.transaction.findMany({
        where: { merchantId: merchant.id },
        select: {
          id: true,
          customerId: true,
          type: true,
          branchName: true,
          staffName: true,
          note: true,
          createdAt: true,
        },
      }),
      session.role === "OWNER"
        ? prisma.pointUsage.aggregate({
            where: {
              merchantId: merchant.id,
              billingMonth: currentBillingMonth,
            },
            _sum: { points: true },
          })
        : Promise.resolve(null),
    ]);

    const computedMetrics = computeMerchantMetrics({
      customers: merchant.customers,
      transactions: allTransactionsForMetrics,
      branches: effectiveBranches,
      stampsRequired: merchant.stampsRequired,
      now,
    });

    const finalMetrics =
      session.role === "BRANCH_STAFF" && matchedBranch
        ? scopeMetricsToBranch(computedMetrics, matchedBranch, now)
        : computedMetrics;

    const scopedTransactions =
      session.role === "BRANCH_STAFF" && matchedBranch
        ? merchant.transactions.filter(
            (tx) => tx.branchName && tx.branchName.trim() === matchedBranch.name.trim()
          )
        : merchant.transactions;

    const monthlyPointsUsed = pointAgg?._sum.points ?? 0;

    const resolvedStampMethod = normalizeStampMethod(merchant.stampMethod);
    const ensuredDailySalt = await ensureMerchantDailySalt(
      merchant.id,
      merchant.selfStampDailySalt,
      merchant.slug
    );
    const canSeeSelfStampQr =
      resolvedStampMethod === "CUSTOMER_QR" && Boolean(merchant.selfStampToken);

    const todayDailyCode = computeDailyStampCode(
      merchant.id,
      ensuredDailySalt,
      getMoroccoDateKey(now)
    );

    const todayDateLabel = formatMoroccoDateLabel(getMoroccoDateKey(now));

    const selfStampUrl =
      canSeeSelfStampQr && session.role === "OWNER" && merchant.selfStampToken
        ? getSelfStampUrl(merchant.slug, merchant.selfStampToken)
        : null;

    const weekDailyCodes =
      session.role === "OWNER"
        ? getUpcomingDailyCodes(merchant.id, ensuredDailySalt, 7, now)
        : [];

    return NextResponse.json({
      merchant: {
        id: merchant.id,
        name: merchant.name,
        slug: merchant.slug,
        niche: merchant.niche,
        city: merchant.city,
        phone: merchant.phone,
        pinCode: "",
        logoIcon: merchant.logoIcon,
        primaryColor: merchant.primaryColor,
        bgGradient: merchant.bgGradient,
        stampsRequired: merchant.stampsRequired,
        rewardName: merchant.rewardName,
        customerPrefix: merchant.customerPrefix,
        loyaltyMode: merchant.loyaltyMode,
        cashbackType: merchant.cashbackType === "POINTS" ? "POINTS" : "CURRENCY",
        cashbackRate: merchant.cashbackRate,
        welcomeCashback: merchant.welcomeCashback,
        minCashbackRedeem: merchant.minCashbackRedeem,
        pointsConversionPoints: merchant.pointsConversionPoints,
        pointsConversionAmount: merchant.pointsConversionAmount,
        currency: merchant.currency,
        vipVisitsThreshold: merchant.vipVisitsThreshold,
        vipCashbackBonus: merchant.vipCashbackBonus,
        referralBonus: merchant.referralBonus,
        latitude: merchant.latitude,
        longitude: merchant.longitude,
        radarMessage: merchant.radarMessage,
        googleMapsUrl: merchant.googleMapsUrl,
        menuUrl: merchant.menuUrl,
        instagramUrl: merchant.instagramUrl,
        facebookUrl: merchant.facebookUrl,
        tiktokUrl: merchant.tiktokUrl,
        whatsappUrl: merchant.whatsappUrl,
        promoTemplates: merchant.promoTemplates || "[]",
        plan: merchant.plan,
        maxBranches: merchant.maxBranches ?? (merchant.plan === "MULTI" ? 3 : 1),
        branches: JSON.stringify(scopedBranches),
        credits: merchant.credits,
        monthlyPointsUsed,
        autoWinback: merchant.autoWinback,
        autoReview: merchant.autoReview,
        autoRadar: merchant.autoRadar,
        autoNearReward: merchant.autoNearReward,
        allowMultiStamps: Boolean(merchant.allowMultiStamps),
        stampMethod: resolvedStampMethod,
        selfStampCooldownHours: normalizeSelfStampCooldownHours(
          merchant.selfStampCooldownHours
        ),
        todayDailyCode,
        todayDateLabel,
        selfStampUrl,
        weekDailyCodes,
        isActive: merchant.isActive,
      },
      customers: merchant.customers,
      transactions: scopedTransactions,
      campaigns: session.role === "OWNER" ? merchant.campaigns : [],
      metrics: finalMetrics,
    });
  } catch (error: unknown) {
    console.error("Error fetching merchant mobile data:", error);
    const msg = error instanceof Error ? error.message : "تعذر جلب بيانات المحل";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

