import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { LRUTTLCache } from "@/lib/cache";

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

export async function GET() {
  try {
    const cached = storesCache.get(CACHE_KEY);
    if (cached) {
      return NextResponse.json({ stores: cached });
    }

    const stores = await prisma.merchant.findMany({
      where: { isActive: true },
      orderBy: [{ name: "asc" }],
      take: 100,
      select: {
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
      },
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
