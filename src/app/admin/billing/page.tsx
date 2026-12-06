import React from "react";
import { redirect } from "next/navigation";
import { buildBillingOverview } from "@/lib/billing";
import AdminBillingClient from "@/components/AdminBillingClient";
import AdminUnauthorizedView from "@/components/AdminUnauthorizedView";
import { checkServerAdminAccess } from "@/lib/admin-users";

export const dynamic = "force-dynamic";

export default async function AdminBillingPage() {
  const access = await checkServerAdminAccess("billing:manage");
  if (!access.session) {
    redirect("/admin/login");
  }
  if (!access.authorized) {
    return <AdminUnauthorizedView defaultPath={access.defaultPath} />;
  }

  const initialOverview = await buildBillingOverview();

  return <AdminBillingClient initialOverview={initialOverview} />;
}
