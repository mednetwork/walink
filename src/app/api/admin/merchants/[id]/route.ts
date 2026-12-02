import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireSuperAdmin } from "@/lib/auth";
import { hasRadarAndReviewsFeature, normalizeMerchantPlan } from "@/lib/pricing";
import { invalidateMerchantCache, standByCodeCache } from "@/lib/cache";
import {
  generateSelfStampSecret,
  normalizeSelfStampCooldownHours,
  normalizeStampMethod,
} from "@/lib/daily-stamp-code";
import {
  normalizeCashbackRate,
  normalizeCashbackType,
  normalizePointsConversion,
} from "@/lib/cashback";
import { syncMerchantAppleWalletLocations } from "@/lib/apple-wallet";

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    if (!(await requireSuperAdmin(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = params;

    const merchant = await prisma.merchant.findUnique({
      where: { id },
      include: {
        customers: {
          orderBy: { lastVisitAt: "desc" },
          take: 20,
        },
        transactions: {
          orderBy: { createdAt: "desc" },
          take: 20,
          include: {
            customer: {
              select: { name: true, phone: true, memberCode: true },
            },
          },
        },
        campaigns: {
          orderBy: { createdAt: "desc" },
        },
        _count: {
          select: {
            customers: true,
            transactions: true,
            campaigns: true,
          },
        },
      },
    });

    if (!merchant) {
      return NextResponse.json(
        { error: "المحل غير موجود" },
        { status: 404 }
      );
    }

    return NextResponse.json(merchant);
  } catch (error) {
    console.error("Error fetching merchant:", error);
    return NextResponse.json(
      { error: "تعذر جلب بيانات المحل" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    if (!(await requireSuperAdmin(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = params;
    const body = await req.json();

    const allowedFields = [
      "name",
      "slug",
      "niche",
      "city",
      "phone",
      "pinCode",
      "logoIcon",
      "primaryColor",
      "bgGradient",
      "stampsRequired",
      "rewardName",
      "customerPrefix",
      "loyaltyMode",
      "cashbackType",
      "cashbackRate",
      "welcomeCashback",
      "minCashbackRedeem",
      "pointsConversionPoints",
      "pointsConversionAmount",
      "currency",
      "latitude",
      "longitude",
      "radarMessage",
      "googleMapsUrl",
      "plan",
      "maxBranches",
      "credits",
      "autoWinback",
      "autoReview",
      "autoRadar",
      "autoNearReward",
      "allowMultiStamps",
      "stampMethod",
      "selfStampCooldownHours",
      "isActive",
      "staffMembers",
      "cooldownMinutes",
      "vipVisitsThreshold",
      "vipCashbackBonus",
      "referralBonus",
      "radarZones",
      "menuUrl",
      "instagramUrl",
      "termsText",
    ];

    const updateData: Record<string, unknown> = {};
    for (const key of allowedFields) {
      if (key in body) {
        if (key === "maxBranches") {
          updateData.maxBranches = Math.max(1, Number(body[key]) || 1);
        } else if (
          key === "stampsRequired" ||
          key === "credits" ||
          key === "cooldownMinutes" ||
          key === "vipVisitsThreshold" ||
          key === "vipCashbackBonus" ||
          key === "referralBonus" ||
          key === "welcomeCashback" ||
          key === "minCashbackRedeem"
        ) {
          updateData[key] = Math.max(0, Number(body[key]) || 0);
        } else if (key === "cashbackType") {
          updateData.cashbackType = normalizeCashbackType(body[key]);
        } else if (key === "cashbackRate") {
          updateData.cashbackRate = Number(body[key]);
        } else if (key === "pointsConversionPoints") {
          updateData.pointsConversionPoints = normalizePointsConversion(
            body[key],
            undefined
          ).pointsConversionPoints;
        } else if (key === "pointsConversionAmount") {
          updateData.pointsConversionAmount = normalizePointsConversion(
            undefined,
            body[key]
          ).pointsConversionAmount;
        } else if (key === "latitude" || key === "longitude") {
          const rawVal = body[key];
          if (rawVal === null || rawVal === "") {
            updateData[key] = null;
          } else {
            const parsedCoord = parseFloat(String(rawVal));
            if (Number.isFinite(parsedCoord) && Math.abs(parsedCoord) > 0.00001) {
              updateData[key] = parsedCoord;
            }
          }
        } else if (key === "stampMethod") {
          updateData.stampMethod = normalizeStampMethod(String(body[key] || ""));
        } else if (key === "selfStampCooldownHours") {
          updateData.selfStampCooldownHours = normalizeSelfStampCooldownHours(
            body[key]
          );
        } else if (
          key.startsWith("auto") ||
          key === "isActive" ||
          key === "allowMultiStamps"
        ) {
          updateData[key] = Boolean(body[key]);
        } else {
          updateData[key] = body[key];
        }
      }
    }

    const existingMerchant = await prisma.merchant.findUnique({
      where: { id },
      select: {
        id: true,
        slug: true,
        plan: true,
        maxBranches: true,
        autoRadar: true,
        latitude: true,
        longitude: true,
        radarMessage: true,
        radarZones: true,
        branches: true,
        cashbackType: true,
        cashbackRate: true,
        vipCashbackBonus: true,
        stampMethod: true,
        selfStampToken: true,
        selfStampDailySalt: true,
        selfStampCooldownHours: true,
      },
    });

    if (!existingMerchant) {
      return NextResponse.json({ error: "المحل غير موجود" }, { status: 404 });
    }

    const effectiveNextCashbackType =
      typeof updateData.cashbackType === "string"
        ? normalizeCashbackType(updateData.cashbackType)
        : normalizeCashbackType(existingMerchant.cashbackType);

    if ("cashbackRate" in updateData) {
      updateData.cashbackRate = normalizeCashbackRate(
        updateData.cashbackRate,
        effectiveNextCashbackType
      );
    }

    if (
      normalizeCashbackType(existingMerchant.cashbackType) !== "POINTS" &&
      effectiveNextCashbackType === "POINTS" &&
      !("vipCashbackBonus" in updateData) &&
      existingMerchant.vipCashbackBonus === 5
    ) {
      updateData.vipCashbackBonus = 0;
    }

    const effectiveNextStampMethod =
      typeof updateData.stampMethod === "string"
        ? normalizeStampMethod(updateData.stampMethod)
        : normalizeStampMethod(existingMerchant.stampMethod);

    if (effectiveNextStampMethod === "CUSTOMER_QR") {
      if (!existingMerchant.selfStampToken) {
        updateData.selfStampToken = generateSelfStampSecret(8);
      }
      if (!existingMerchant.selfStampDailySalt) {
        updateData.selfStampDailySalt = generateSelfStampSecret(8);
      }
    }

    if ("plan" in updateData || "maxBranches" in updateData) {
      const candidatePlan =
        typeof updateData.plan === "string"
          ? updateData.plan
          : existingMerchant.plan || "GROWTH";
      const candidateBranches =
        typeof updateData.maxBranches === "number"
          ? updateData.maxBranches
          : existingMerchant.maxBranches || 1;
      const normalized = normalizeMerchantPlan(candidatePlan, candidateBranches);
      updateData.plan = normalized;
      if (normalized === "STARTER") {
        updateData.maxBranches = 1;
        updateData.autoRadar = false;
        updateData.autoReview = false;
      } else if (normalized === "MULTI") {
        updateData.maxBranches = Math.max(2, candidateBranches);
      } else {
        updateData.maxBranches = 1;
      }
      if (!hasRadarAndReviewsFeature(normalized)) {
        updateData.autoRadar = false;
        updateData.autoReview = false;
      }
    }

    const updated = await prisma.merchant.update({
      where: { id },
      data: updateData,
    });

    invalidateMerchantCache(existingMerchant.slug);
    invalidateMerchantCache(updated.slug);
    standByCodeCache.clear();

    const radarLocationsChanged =
      updated.plan !== existingMerchant.plan ||
      updated.autoRadar !== existingMerchant.autoRadar ||
      updated.latitude !== existingMerchant.latitude ||
      updated.longitude !== existingMerchant.longitude ||
      updated.radarMessage !== existingMerchant.radarMessage ||
      updated.radarZones !== existingMerchant.radarZones ||
      updated.branches !== existingMerchant.branches;

    if (radarLocationsChanged) {
      await syncMerchantAppleWalletLocations(updated.id);
    }

    return NextResponse.json(updated);
  } catch (error: unknown) {
    console.error("Error updating merchant:", error);
    const msg = error instanceof Error ? error.message : "تعذر تحديث المحل";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    if (!(await requireSuperAdmin(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = params;

    const deleted = await prisma.merchant.delete({
      where: { id },
      select: { slug: true },
    });

    invalidateMerchantCache(deleted.slug);
    standByCodeCache.clear();

    return NextResponse.json({ success: true, message: "تم حذف المحل بنجاح" });
  } catch (error: unknown) {
    console.error("Error deleting merchant:", error);
    const msg = error instanceof Error ? error.message : "تعذر حذف المحل";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

