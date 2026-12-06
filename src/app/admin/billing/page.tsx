import React from "react";
import { buildBillingOverview } from "@/lib/billing";
import AdminBillingClient from "@/components/AdminBillingClient";

export const dynamic = "force-dynamic";

export default async function AdminBillingPage() {
  const initialOverview = await buildBillingOverview();

  return <AdminBillingClient initialOverview={initialOverview} />;
}
