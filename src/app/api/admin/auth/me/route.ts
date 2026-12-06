import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME } from "@/lib/auth";
import {
  buildRevokedAdminResponse,
  getDefaultAdminLandingPath,
  resolveLiveAdminSession,
} from "@/lib/admin-users";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;

  if (!token) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  const session = await resolveLiveAdminSession(token);
  if (!session) {
    return buildRevokedAdminResponse("انتهت صلاحية الجلسة");
  }

  return NextResponse.json({
    authenticated: true,
    role: session.role,
    userId: session.userId,
    username: session.username,
    name: session.name,
    permissions: session.permissions,
    defaultPath: getDefaultAdminLandingPath(session),
    expiresAt: session.expiresAt,
  });
}
