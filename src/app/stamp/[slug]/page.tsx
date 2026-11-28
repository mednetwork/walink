import React from "react";
import { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import prisma from "@/lib/prisma";
import { timingSafeCompare } from "@/lib/daily-stamp-code";
import SelfStampClient from "@/components/SelfStampClient";

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#EFEAE4",
};

interface SelfStampPageProps {
  params: {
    slug: string;
  };
  searchParams?: {
    k?: string;
    lang?: string;
  };
}

export async function generateMetadata({
  params,
  searchParams,
}: SelfStampPageProps): Promise<Metadata> {
  const { slug } = params;
  const lang = searchParams?.lang === "fr" || searchParams?.lang === "es" ? searchParams.lang : "ar";

  const merchant = await prisma.merchant.findUnique({
    where: { slug },
    select: { name: true, city: true, isActive: true, stampMethod: true },
  });

  if (!merchant || !merchant.isActive || merchant.stampMethod !== "CUSTOMER_QR") {
    return {
      title: "الصفحة غير متاحة",
    };
  }

  return {
    title:
      lang === "fr"
        ? `Ajouter un tampon - ${merchant.name}`
        : lang === "es"
          ? `Añadir sello - ${merchant.name}`
          : `إضافة ختم الزيارة - ${merchant.name}`,
    description: `${merchant.name} (${merchant.city})`,
  };
}

export default async function SelfStampPage({
  params,
  searchParams,
}: SelfStampPageProps) {
  const { slug } = params;
  const providedToken =
    typeof searchParams?.k === "string" ? searchParams.k.trim() : "";

  const merchant = await prisma.merchant.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      name: true,
      city: true,
      niche: true,
      logoIcon: true,
      primaryColor: true,
      stampsRequired: true,
      rewardName: true,
      loyaltyMode: true,
      selfStampCooldownHours: true,
      stampMethod: true,
      selfStampToken: true,
      isActive: true,
    },
  });

  if (
    !merchant ||
    !merchant.isActive ||
    merchant.stampMethod !== "CUSTOMER_QR" ||
    !merchant.selfStampToken ||
    !timingSafeCompare(providedToken, merchant.selfStampToken)
  ) {
    notFound();
  }

  return (
    <SelfStampClient
      merchant={{
        slug: merchant.slug,
        name: merchant.name,
        city: merchant.city,
        niche: merchant.niche,
        logoIcon: merchant.logoIcon,
        primaryColor: merchant.primaryColor,
        stampsRequired: merchant.stampsRequired,
        rewardName: merchant.rewardName,
        loyaltyMode: merchant.loyaltyMode,
        cooldownHours: merchant.selfStampCooldownHours || 12,
      }}
      stampToken={providedToken}
    />
  );
}
