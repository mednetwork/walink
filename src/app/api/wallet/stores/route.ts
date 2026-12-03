import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  LRUTTLCache,
  getCachedMerchantPublicBySlug,
  getCachedStandByCode,
} from "@/lib/cache";

export const dynamic = "force-dynamic";

export interface PublicWalletStoreSummary {
  id: string;
  slug: string;
  name: string;
  niche: string;
  city: string;
  logoIcon: string;
  primaryColor: string;
  rewardName: string;
  loyaltyMode: string;
  cashbackType: string;
  minCashbackRedeem: number;
}

const storesCache = new LRUTTLCache<PublicWalletStoreSummary[]>({
  maxSize: 5,
  defaultTtlMs: 60_000,
});

const CACHE_KEY = "active-wallet-stores-v1";

const STORE_PUBLIC_SELECT = {
  id: true,
  slug: true,
  name: true,
  niche: true,
  city: true,
  logoIcon: true,
  primaryColor: true,
  rewardName: true,
  loyaltyMode: true,
  cashbackType: true,
  minCashbackRedeem: true,
} as const;

export async function GET(req: NextRequest) {
  try {
    const rawSlug = req.nextUrl.searchParams.get("slug")?.trim() || "";
    const rawStand = req.nextUrl.searchParams.get("standCode")?.trim() || "";

    if (rawSlug || rawStand) {
      let resolvedSlug = rawSlug;
      if (!resolvedSlug && rawStand) {
        const stand = await getCachedStandByCode(rawStand);
        if (!stand || !stand.merchantSlug || !stand.merchantIsActive) {
          return NextResponse.json(
            { error: "رمز الكاونتر غير مرتبط بأي متجر نشط حالياً" },
            { status: 404 }
          );
        }
        resolvedSlug = stand.merchantSlug;
      }

      const cachedMerchant = await getCachedMerchantPublicBySlug(resolvedSlug);
      if (!cachedMerchant || !cachedMerchant.isActive) {
        return NextResponse.json(
          { error: "المتجر غير موجود أو غير نشط حالياً" },
          { status: 404 }
        );
      }

      const store: PublicWalletStoreSummary = {
        id: cachedMerchant.id,
        slug: cachedMerchant.slug,
        name: cachedMerchant.name,
        niche: cachedMerchant.niche,
        city: cachedMerchant.city,
        logoIcon: cachedMerchant.logoIcon,
        primaryColor: cachedMerchant.primaryColor,
        rewardName: cachedMerchant.rewardName,
        loyaltyMode: cachedMerchant.loyaltyMode,
        cashbackType: cachedMerchant.cashbackType,
        minCashbackRedeem: cachedMerchant.minCashbackRedeem,
      };
      return NextResponse.json({ store });
    }

    const cached = storesCache.get(CACHE_KEY);
    if (cached) {
      return NextResponse.json({ stores: cached });
    }

    const stores = await prisma.merchant.findMany({
      where: { isActive: true },
      orderBy: [{ name: "asc" }],
      take: 100,
      select: STORE_PUBLIC_SELECT,
    });

    storesCache.set(CACHE_KEY, stores);
    return NextResponse.json({ stores });
  } catch (error) {
    console.error("[WalletStores] GET error:", error);
    return NextResponse.json(
      { error: "تعذر تحميل قائمة المتاجر المشاركة" },
      { status: 500 }
    );
  }
}
