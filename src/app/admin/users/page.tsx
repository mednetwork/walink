import React from "react";
import { redirect } from "next/navigation";
import {
  checkServerAdminAccess,
  listStoredAdminUsers,
  toPublicAdminUser,
} from "@/lib/admin-users";
import AdminUnauthorizedView from "@/components/AdminUnauthorizedView";
import AdminUsersClient from "@/components/AdminUsersClient";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  const access = await checkServerAdminAccess("SUPER_ADMIN");
  if (!access.session) {
    redirect("/admin/login");
  }
  if (!access.authorized) {
    return <AdminUnauthorizedView defaultPath={access.defaultPath} />;
  }

  const users = await listStoredAdminUsers({ bypassCache: true });

  return <AdminUsersClient initialUsers={users.map(toPublicAdminUser)} />;
}
