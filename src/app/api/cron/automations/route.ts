import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAdminAccess } from "@/lib/admin-users";
import { timingSafeCompare } from "@/lib/daily-stamp-code";
import { ensureRuntimeEnvLoaded } from "@/lib/runtime-env";
import {
  dispatchBatchLockScreenPushes,
  type UnifiedPushJob,
} from "@/lib/push-dispatcher";
import { formatBillingMonth } from "@/lib/pricing";
import { chunkArray } from "@/lib/utils";
import {
  buildBillingOverview,
  getBillingLockedMerchantIds,
} from "@/lib/billing";

const BULK_INSERT_CHUNK_SIZE = 250;

async function isAuthorizedCronRequest(req: NextRequest): Promise<boolean> {
  ensureRuntimeEnvLoaded();
  const auth = await requireAdminAccess(req, "automations:manage");
  if (!auth.response) {
    return true;
  }
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return false;
  }
  const authHeader = req.headers.get("authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return false;
  }
  const token = authHeader.slice(7).trim();
  return token.length > 0 && timingSafeCompare(token, cronSecret);
}

export async function GET(req: NextRequest) {
  if (!(await isAuthorizedCronRequest(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return handleCron(req);
}

export async function POST(req: NextRequest) {
  if (!(await isAuthorizedCronRequest(req))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return handleCron(req);
}

async function handleCron(req: NextRequest) {
  try {
    let merchantId: string | undefined;
    let forceDemo = false;

    if (req.method === "POST") {
      try {
        const body = await req.json();
        merchantId = body.merchantId;
        forceDemo = Boolean(body.forceDemo);
      } catch {
        // empty body ok
      }
    } else {
      const { searchParams } = new URL(req.url);
      merchantId = searchParams.get("merchantId") || undefined;
      forceDemo = searchParams.get("forceDemo") === "true";
    }

    const whereClause: {
      isActive: boolean;
      id?: string;
      OR?: Array<{ autoWinback: boolean } | { autoNearReward: boolean }>;
    } = { isActive: true };
    if (merchantId) {
      whereClause.id = merchantId;
    } else {
      whereClause.OR = [{ autoWinback: true }, { autoNearReward: true }];
    }

    const [allMerchants, lockedMerchantIds] = await Promise.all([
      prisma.merchant.findMany({
        where: whereClause,
      }),
      getBillingLockedMerchantIds({ bypassCache: true }),
    ]);

    const merchants = allMerchants.filter((m) => !lockedMerchantIds.has(m.id));

    const executionLog: Array<{
      merchantName: string;
      merchantSlug: string;
      winbacks: number;
      nearRewards: number;
      creditsDeducted: number;
    }> = [];

    let totalWinbacks = 0;
    let totalNearRewards = 0;
    let totalCreditsDeducted = 0;

    const now = new Date();
    const billingMonth = formatBillingMonth(now);
    const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const PER_MERCHANT_CRON_BATCH_CAP = 500;

    const notificationsToCreate: Array<{
      merchantId: string;
      customerId: string;
      type: string;
      title: string;
      body: string;
      actionUrl: string;
    }> = [];

    const pointUsagesToCreate: Array<{
      merchantId: string;
      points: number;
      source: string;
      billingMonth: string;
    }> = [];

    const campaignsToCreate: Array<{
      merchantId: string;
      title: string;
      message: string;
      audience: string;
      sentCount: number;
      creditsUsed: number;
    }> = [];

    const walletPushJobs: UnifiedPushJob[] = [];
    const notifiedCustomerIds = new Set<string>();

    const customerPushSelect = {
      id: true,
      merchantId: true,
      name: true,
      phone: true,
      passSerial: true,
      memberCode: true,
      loyaltyType: true,
      stamps: true,
      cashbackBalance: true,
      totalCashbackEarned: true,
      totalVisits: true,
      rewardsRedeemed: true,
      isVip: true,
      isActivated: true,
      lastVisitAt: true,
      applePushToken: true,
      pushSubscription: true,
    } as const;

    for (const merchant of merchants) {
      let merchantWinbacks = 0;
      let merchantNearRewards = 0;

      // -------------------------------------------------------------
      // 1. 15-Day Win-Back Engine (autoWinback) — DB-filtered + 14-day Idempotency
      // -------------------------------------------------------------
      if (merchant.autoWinback) {
        const [recentWinbackNotifs, candidateQuiet] = await Promise.all([
          !forceDemo
            ? prisma.notification.findMany({
                where: {
                  merchantId: merchant.id,
                  type: "WINBACK",
                  createdAt: { gte: fourteenDaysAgo },
                  customerId: { not: null },
                },
                select: { customerId: true },
              })
            : Promise.resolve([]),
          prisma.customer.findMany({
            where: {
              merchantId: merchant.id,
              lastVisitAt: { lte: fourteenDaysAgo },
            },
            orderBy: { lastVisitAt: "asc" },
            take: PER_MERCHANT_CRON_BATCH_CAP,
            select: customerPushSelect,
          }),
        ]);

        const recentlyWinbackedIds = new Set(
          recentWinbackNotifs
            .map((n) => n.customerId)
            .filter((cid): cid is string => Boolean(cid))
        );

        let quietCustomers = candidateQuiet.filter(
          (c) => !recentlyWinbackedIds.has(c.id)
        );

        // If forceDemo is requested and no natural inactive customers exist, pick oldest visitor
        if (quietCustomers.length === 0 && forceDemo) {
          const oldestCustomer = await prisma.customer.findFirst({
            where: { merchantId: merchant.id },
            orderBy: { lastVisitAt: "asc" },
            select: customerPushSelect,
          });
          if (oldestCustomer) {
            quietCustomers = [oldestCustomer];
          }
        }

        for (const customer of quietCustomers) {
          const notifTitle = "توحشناك! 🎁";
          const notifBody = `توحشناك ${merchant.customerPrefix} ${customer.name}! هادي كثر من 15 يوم ما بانتيش عندنا في ${merchant.name}. دوز هاد السيمانة وعندك طابع هدية 🎁`;

          notificationsToCreate.push({
            merchantId: merchant.id,
            customerId: customer.id,
            type: "WINBACK",
            title: notifTitle,
            body: notifBody,
            actionUrl: `/pass/${customer.passSerial}`,
          });

          notifiedCustomerIds.add(customer.id);
          walletPushJobs.push({
            customer,
            merchant,
            title: notifTitle,
            body: notifBody,
            tag: `winback-${merchant.id}`,
          });

          merchantWinbacks++;
        }

        if (merchantWinbacks > 0) {
          pointUsagesToCreate.push({
            merchantId: merchant.id,
            points: merchantWinbacks,
            source: "WINBACK",
            billingMonth,
          });

          campaignsToCreate.push({
            merchantId: merchant.id,
            title: "أوتوماتيك: استرجاع الزبناء الغابرين (Win-Back)",
            message: `تم إرسال دعوة استرجاع إلى ${merchantWinbacks} زبون غائب منذ أكثر من 14 يوماً.`,
            audience: "QUIET",
            sentCount: merchantWinbacks,
            creditsUsed: merchantWinbacks,
          });
        }
      }

      // -------------------------------------------------------------
      // 2. Near-Reward Nudge Engine (autoNearReward) — DB-filtered + 7-day Idempotency
      // -------------------------------------------------------------
      if (merchant.autoNearReward) {
        const [recentNearNotifs, candidateNear] = await Promise.all([
          !forceDemo
            ? prisma.notification.findMany({
                where: {
                  merchantId: merchant.id,
                  type: "NEAR_REWARD",
                  createdAt: { gte: sevenDaysAgo },
                  customerId: { not: null },
                },
                select: { customerId: true },
              })
            : Promise.resolve([]),
          prisma.customer.findMany({
            where: {
              merchantId: merchant.id,
              stamps: {
                gte: Math.max(0, merchant.stampsRequired - 1),
                lt: merchant.stampsRequired,
              },
            },
            orderBy: { lastVisitAt: "desc" },
            take: PER_MERCHANT_CRON_BATCH_CAP,
            select: customerPushSelect,
          }),
        ]);

        const recentlyNearNotifiedIds = new Set(
          recentNearNotifs
            .map((n) => n.customerId)
            .filter((cid): cid is string => Boolean(cid))
        );

        let nearCustomers = candidateNear.filter(
          (c) => !recentlyNearNotifiedIds.has(c.id)
        );

        if (nearCustomers.length === 0 && forceDemo) {
          const sampleCustomer = await prisma.customer.findFirst({
            where: { merchantId: merchant.id },
            orderBy: { lastVisitAt: "desc" },
            select: customerPushSelect,
          });
          if (sampleCustomer) {
            nearCustomers = [sampleCustomer];
          }
        }

        for (const customer of nearCustomers) {
          const nearTitle = `${merchant.name} • باقي ليك غير طابع واحد! ☕`;
          const nearBody = `باقي ليك غير طابع واحد على ${merchant.rewardName} فـ ${merchant.name}! دوز كمل الكارط ديالك اليوم.`;
          notificationsToCreate.push({
            merchantId: merchant.id,
            customerId: customer.id,
            type: "NEAR_REWARD",
            title: nearTitle,
            body: nearBody,
            actionUrl: `/pass/${customer.passSerial}`,
          });

          notifiedCustomerIds.add(customer.id);
          walletPushJobs.push({
            customer,
            merchant,
            title: nearTitle,
            body: nearBody,
            tag: `near-${merchant.id}`,
          });

          merchantNearRewards++;
        }
      }

      totalWinbacks += merchantWinbacks;
      totalNearRewards += merchantNearRewards;
      totalCreditsDeducted += merchantWinbacks;

      executionLog.push({
        merchantName: merchant.name,
        merchantSlug: merchant.slug,
        winbacks: merchantWinbacks,
        nearRewards: merchantNearRewards,
        creditsDeducted: merchantWinbacks,
      });
    }

    // Batch-persist all DB records in chunked transactions instead of 2N sequential queries
    if (
      notificationsToCreate.length > 0 ||
      pointUsagesToCreate.length > 0 ||
      campaignsToCreate.length > 0
    ) {
      const updatedCustomerIdList = Array.from(notifiedCustomerIds);
      await prisma.$transaction(async (tx) => {
        for (const notifChunk of chunkArray(notificationsToCreate, BULK_INSERT_CHUNK_SIZE)) {
          await tx.notification.createMany({ data: notifChunk });
        }
        for (const idChunk of chunkArray(updatedCustomerIdList, BULK_INSERT_CHUNK_SIZE)) {
          await tx.customer.updateMany({
            where: { id: { in: idChunk } },
            data: { updatedAt: now },
          });
        }
        if (pointUsagesToCreate.length > 0) {
          await tx.pointUsage.createMany({ data: pointUsagesToCreate });
        }
        if (campaignsToCreate.length > 0) {
          await tx.campaign.createMany({ data: campaignsToCreate });
        }
      });
    }

    // Dispatch Google Wallet, Apple Wallet APNs & Web Push strictly post-commit
    if (walletPushJobs.length > 0) {
      await dispatchBatchLockScreenPushes(walletPushJobs, 10);
    }

    // Isolated daily billing cycle generation + automatic merchant invoice push alerts
    let billingSyncOk = false;
    try {
      await buildBillingOverview();
      billingSyncOk = true;
    } catch (billingErr) {
      console.warn("[Cron] Non-blocking daily billing sync warning:", billingErr);
    }

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      merchantsProcessed: merchants.length,
      billingSyncOk,
      stats: {
        winbacksSent: totalWinbacks,
        nearRewardsSent: totalNearRewards,
        totalNotifications: totalWinbacks + totalNearRewards,
        creditsDeducted: totalCreditsDeducted,
      },
      log: executionLog,
    });
  } catch (error: unknown) {
    console.error("Cron automation error:", error);
    const msg = error instanceof Error ? error.message : "خطأ أثناء تشغيل محرك الأتمتة";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
