import React from "react";
import { Metadata } from "next";
import {
  loadCustomerWalletPayload,
  readCustomerSessionFromCookies,
} from "@/lib/customer-session";
import MultiStoreWalletShell from "@/components/MultiStoreWalletShell";

export const dynamic = "force-dynamic";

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
  searchParams?: { store?: string };
}) {
  const session = await readCustomerSessionFromCookies();

  if (!session?.phone) {
    return (
      <MultiStoreWalletShell
        initialIdentity={null}
        initialCards={[]}
        needsUnlock={true}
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
      />
    );
  }

  return (
    <MultiStoreWalletShell
      initialIdentity={wallet.identity}
      initialCards={wallet.cards}
      initialActiveSerial={searchParams?.store ?? null}
      needsUnlock={false}
    />
  );
}
