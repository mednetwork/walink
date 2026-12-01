import React from "react";
import { Metadata } from "next";
import { AlertTriangle } from "lucide-react";
import prisma from "@/lib/prisma";
import { getCachedMerchantPublicBySlug } from "@/lib/cache";
import {
  readCustomerSessionFromCookies,
  resolveIdentityReferralForMerchant,
} from "@/lib/customer-session";
import { createJoinStampProof, normalizeStampMethod } from "@/lib/daily-stamp-code";
import JoinFormClient from "@/components/JoinFormClient";

export const dynamic = "force-dynamic";

interface JoinPageProps {
  params: {
    slug: string;
  };
}

export async function generateMetadata({
  params,
}: JoinPageProps): Promise<Metadata> {
  const { slug } = params;
  const merchant = await getCachedMerchantPublicBySlug(slug);

  if (!merchant) {
    return {
      title: "المحل غير موجود",
    };
  }

  return {
    title: `بطاقة الولاء - ${merchant.name} (${merchant.city})`,
    description: `سجّل الآن في بطاقة الولاء الخاصة بـ ${merchant.name} واحصل على مكافأة ${merchant.rewardName}. بدون تطبيق!`,
  };
}

export default async function CustomerJoinPage({ params }: JoinPageProps) {
  const { slug } = params;

  const merchant = await getCachedMerchantPublicBySlug(slug);

  if (!merchant || !merchant.isActive) {
    return (
      <div className="min-h-screen bg-[#EFEAE4] text-[#161514] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white p-8 rounded-3xl text-center space-y-4 border border-[#161514]/10 shadow-sm">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-600 border border-amber-500/20 mx-auto flex items-center justify-center">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold text-[#161514]">المحل غير متاح حالياً</h1>
          <p className="text-xs text-[#161514]/65 leading-relaxed">
            عذراً، هذا المحل التجاري غير مفعل أو أن الرابط غير صحيح.
          </p>
        </div>
      </div>
    );
  }

  let joinStampProof = "";
  if (normalizeStampMethod(merchant.stampMethod) === "CUSTOMER_QR") {
    const secretRow = await prisma.merchant.findUnique({
      where: { id: merchant.id },
      select: { selfStampDailySalt: true },
    });
    if (secretRow?.selfStampDailySalt) {
      joinStampProof = createJoinStampProof(
        merchant.id,
        secretRow.selfStampDailySalt
      );
    }
  }

  const session = await readCustomerSessionFromCookies();
  let sessionCustomer: {
    phone: string;
    name: string;
    existingPassSerial: string | null;
    lockedLoyaltyType: "STAMPS" | "CASHBACK" | null;
  } | null = null;

  if (session?.phone) {
    const [identity, existingCard, referralInfo] = await Promise.all([
      prisma.customerIdentity.findUnique({
        where: { phone: session.phone },
        select: { name: true },
      }),
      prisma.customer.findUnique({
        where: {
          merchantId_phone: {
            merchantId: merchant.id,
            phone: session.phone,
          },
        },
        select: { passSerial: true, name: true },
      }),
      resolveIdentityReferralForMerchant(session.phone, merchant.id),
    ]);

    sessionCustomer = {
      phone: session.phone,
      name: existingCard?.name || identity?.name || "",
      existingPassSerial: existingCard?.passSerial ?? null,
      lockedLoyaltyType: referralInfo.referrerLoyaltyType,
    };
  }

  return (
    <JoinFormClient
      merchant={merchant}
      joinStampProof={joinStampProof}
      sessionCustomer={sessionCustomer}
    />
  );
}
