import React from "react";
import { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import {
  loadCustomerWalletPayload,
  readCustomerSessionFromCookies,
} from "@/lib/customer-session";
import {
  isSupportedCustomerLocale,
  resolveDeviceLocaleFromString,
} from "@/lib/customer-locale";
import MultiStoreWalletShell from "@/components/MultiStoreWalletShell";

export const dynamic = "force-dynamic";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  minimumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#EFEAE4",
};

export const metadata: Metadata = {
  title: "بطاقاتي • محفظة الوفاء",
  description: "محفظتك الرقمية الموحدة لجمع الأختام والكاش باك في جميع متاجر Walink.",
  manifest: "/api/wallet/manifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "بطاقاتي",
  },
  other: {
    "mobile-web-app-capable": "yes",
  },
};

export default async function UnifiedWalletPage({
  searchParams,
}: {
  searchParams?: { store?: string; lang?: string };
}) {
  const headerList = headers();
  const initialLocale = isSupportedCustomerLocale(searchParams?.lang)
    ? searchParams.lang
    : resolveDeviceLocaleFromString(headerList.get("accept-language"));

  const session = await readCustomerSessionFromCookies();

  if (!session?.phone) {
    return (
      <MultiStoreWalletShell
        initialIdentity={null}
        initialCards={[]}
        needsUnlock={true}
        initialLocale={initialLocale}
      />
    );
  }

  const wallet = await loadCustomerWalletPayload(session.phone, {
    ensureForExistingCards: true,
  });

  if (!wallet) {
    return (
      <MultiStoreWalletShell
        initialIdentity={null}
        initialCards={[]}
        needsUnlock={true}
        initialLocale={initialLocale}
      />
    );
  }

  return (
    <MultiStoreWalletShell
      initialIdentity={wallet.identity}
      initialCards={wallet.cards}
      initialActiveSerial={searchParams?.store ?? null}
      needsUnlock={false}
      initialLocale={initialLocale}
    />
  );
}
