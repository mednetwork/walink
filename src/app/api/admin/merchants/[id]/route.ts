import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hasAdminPermission, requireAdminAccess } from "@/lib/admin-users";
import { validateAndSanitizeStaffMembers } from "@/lib/branches";
import { sanitizeHttpUrl } from "@/lib/social-links";
import { hasRadarAndReviewsFeature, normalizeMerchantPlan } from "@/lib/pricing";
import {
  invalidateActiveWalletStoresCache,
  invalidateMerchantCache,
  invalidateStandCache,
  standByCodeCache,
} from "@/lib/cache";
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
    const auth = await requireAdminAccess(req, "merchants:view");
    if (auth.response) return auth.response;
    const { id } = params;

    const canManageMerchants = hasAdminPermission(
      auth.session,
      "merchants:manage"
    );

    const merchant = canManageMerchants
      ? await prisma.merchant.findUnique({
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
        })
      : await prisma.merchant.findUnique({
          where: { id },
          select: {
            id: true,
            slug: true,
            name: true,
            niche: true,
            city: true,
            phone: true,
            logoIcon: true,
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
            cooldownMinutes: true,
            vipVisitsThreshold: true,
            vipCashbackBonus: true,
            referralBonus: true,
            radarZones: true,
            promoTemplates: true,
            branches: true,
            menuUrl: true,
            instagramUrl: true,
            facebookUrl: true,
            tiktokUrl: true,
            whatsappUrl: true,
            termsText: true,
            plan: true,
            maxBranches: true,
            credits: true,
            autoWinback: true,
            autoBirthday: true,
            autoReview: true,
            autoRadar: true,
            autoNearReward: true,
            allowMultiStamps: true,
            stampMethod: true,
            selfStampCooldownHours: true,
            isActive: true,
            careExpiresAt: true,
            createdAt: true,
            updatedAt: true,
            customers: {
              orderBy: { lastVisitAt: "desc" },
              take: 20,
              select: {
                id: true,
                name: true,
                phone: true,
                memberCode: true,
                passSerial: true,
                loyaltyType: true,
                stamps: true,
                cashbackBalance: true,
                totalVisits: true,
                rewardsRedeemed: true,
                isVip: true,
                isActivated: true,
                lastVisitAt: true,
                createdAt: true,
              },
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
    const auth = await requireAdminAccess(req, "merchants:manage");
    if (auth.response) return auth.response;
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
          key === "googleMapsUrl" ||
          key === "menuUrl" ||
          key === "instagramUrl"
        ) {
          const rawUrl = typeof body[key] === "string" ? body[key].trim() : "";
          if (!rawUrl) {
            updateData[key] = null;
          } else {
            const safeUrl = sanitizeHttpUrl(rawUrl);
            if (!safeUrl) {
              return NextResponse.json(
                { error: `رابط غير صالح في الحقل ${key}. يرجى استخدام رابط يبدأ بـ https://` },
                { status: 400 }
              );
            }
            updateData[key] = safeUrl;
          }
        } else if (key === "staffMembers") {
          const staffCheck = validateAndSanitizeStaffMembers(
            body[key],
            typeof body.pinCode === "string" ? body.pinCode : undefined,
            "ar"
          );
          if (!staffCheck.ok) {
            return NextResponse.json({ error: staffCheck.error }, { status: 400 });
          }
          updateData.staffMembers = staffCheck.serialized;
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
    invalidateActiveWalletStoresCache();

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
    const auth = await requireAdminAccess(req, "merchants:delete");
    if (auth.response) return auth.response;
    const { id } = params;

    const merchant = await prisma.merchant.findUnique({
      where: { id },
      select: {
        id: true,
        slug: true,
        name: true,
        customers: {
          select: {
            phone: true,
            name: true,
            passSerial: true,
          },
        },
        qrStands: {
          select: {
            code: true,
          },
        },
      },
    });

    if (!merchant) {
      return NextResponse.json({ error: "المحل غير موجود" }, { status: 404 });
    }

    // 1. Preserve every customer account in CustomerIdentity in O(1) batch queries (Zero N+1)
    //    so deleting a store removes ONLY this store's loyalty card and never deletes customers.
    const uniquePhoneToName = new Map<string, string>();
    const deletedPassSerials: string[] = [];

    for (const card of merchant.customers) {
      const cleanPhone = card.phone.trim();
      if (cleanPhone && !uniquePhoneToName.has(cleanPhone)) {
        uniquePhoneToName.set(cleanPhone, card.name.trim() || "زبون والينك");
      }
      if (card.passSerial) {
        deletedPassSerials.push(card.passSerial);
      }
    }

    const uniquePhones = Array.from(uniquePhoneToName.keys());
    if (uniquePhones.length > 0) {
      const existingIdentities = await prisma.customerIdentity.findMany({
        where: { phone: { in: uniquePhones } },
        select: { phone: true },
      });
      const existingPhoneSet = new Set(existingIdentities.map((item) => item.phone));

      const missingIdentities = uniquePhones
        .filter((phone) => !existingPhoneSet.has(phone))
        .map((phone) => ({
          phone,
          name: uniquePhoneToName.get(phone) || "زبون والينك",
          referralCode: `WL${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
        }));

      if (missingIdentities.length > 0) {
        await prisma.customerIdentity.createMany({
          data: missingIdentities,
          skipDuplicates: true,
        });
      }
    }

    const linkedStandCodes = merchant.qrStands.map((stand) => stand.code);

    // 2. Atomically unlink QR stands, delete all merchant-scoped data & cards (leaf-to-parent),
    //    and repair CustomerIdentity.defaultPassSerial if it pointed to a deleted card.
    const txResult = await prisma.$transaction(
      async (tx) => {
        await tx.qrStand.updateMany({
          where: { merchantId: id },
          data: {
            merchantId: null,
            branchName: null,
            assignedAt: null,
          },
        });

        await tx.notification.deleteMany({ where: { merchantId: id } });
        await tx.transaction.deleteMany({ where: { merchantId: id } });
        await tx.pointUsage.deleteMany({ where: { merchantId: id } });
        await tx.campaign.deleteMany({ where: { merchantId: id } });
        await tx.merchantInvoice.deleteMany({ where: { merchantId: id } });
        const deletedCards = await tx.customer.deleteMany({
          where: { merchantId: id },
        });
        await tx.merchant.delete({ where: { id } });

        if (deletedPassSerials.length > 0) {
          const affectedIdentities = await tx.customerIdentity.findMany({
            where: { defaultPassSerial: { in: deletedPassSerials } },
            select: { id: true, phone: true },
          });

          if (affectedIdentities.length > 0) {
            const affectedPhones = affectedIdentities.map((item) => item.phone);
            const remainingCards = await tx.customer.findMany({
              where: { phone: { in: affectedPhones } },
              orderBy: { lastVisitAt: "desc" },
              select: { phone: true, passSerial: true },
            });

            const newestPassByPhone = new Map<string, string>();
            for (const card of remainingCards) {
              if (!newestPassByPhone.has(card.phone)) {
                newestPassByPhone.set(card.phone, card.passSerial);
              }
            }

            await Promise.all(
              affectedIdentities.map((identity) =>
                tx.customerIdentity.update({
                  where: { id: identity.id },
                  data: {
                    defaultPassSerial: newestPassByPhone.get(identity.phone) ?? null,
                  },
                })
              )
            );
          }
        }

        return {
          deletedCardsCount: deletedCards.count,
        };
      },
      { timeout: 20000 }
    );

    // 3. Full cache invalidation (merchant public config, unlinked QR stands, active wallet stores)
    invalidateMerchantCache(merchant.slug);
    for (const code of linkedStandCodes) {
      invalidateStandCache(code);
    }
    standByCodeCache.clear();
    invalidateActiveWalletStoresCache();

    return NextResponse.json({
      success: true,
      message: "تم حذف المتجر وبطاقاته بنجاح مع الإبقاء على حسابات الزبائن",
      deletedCardsCount: txResult.deletedCardsCount,
      preservedCustomersCount: uniquePhones.length,
      unlinkedStandsCount: linkedStandCodes.length,
    });
  } catch (error: unknown) {
    console.error("Error deleting merchant:", error);
    const msg = error instanceof Error ? error.message : "تعذر حذف المحل";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

