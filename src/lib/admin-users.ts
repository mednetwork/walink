import crypto from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  ADMIN_COOKIE_NAME,
  ALL_ADMIN_PERMISSIONS,
  STAFF_ASSIGNABLE_PERMISSIONS,
  verifyAdminToken,
  type AdminPermission,
  type VerifiedAdminSession,
} from "@/lib/auth";
import { ensureRuntimeEnvLoaded } from "@/lib/runtime-env";

export const ADMIN_USERS_SETTING_KEY = "admin:users";

export interface StoredAdminUser {
  id: string;
  name: string;
  username: string; // normalized lowercase
  roleLabel: string;
  passwordHash: string; // scrypt hex
  salt: string; // 16-byte random hex
  permissions: AdminPermission[];
  isActive: boolean;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface PublicAdminUserDto {
  id: string;
  name: string;
  username: string;
  roleLabel: string;
  permissions: AdminPermission[];
  isActive: boolean;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export function toPublicAdminUser(user: StoredAdminUser): PublicAdminUserDto {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    roleLabel: user.roleLabel,
    permissions: sanitizeStaffPermissions(user.permissions),
    isActive: user.isActive,
    tokenVersion: user.tokenVersion,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export function normalizeAdminUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function sanitizeStaffPermissions(raw: unknown): AdminPermission[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<AdminPermission>();
  for (const item of raw) {
    if (
      typeof item === "string" &&
      STAFF_ASSIGNABLE_PERMISSIONS.includes(item as AdminPermission)
    ) {
      seen.add(item as AdminPermission);
    }
  }
  return Array.from(seen);
}

const scryptAsync = promisify(crypto.scrypt);

export async function hashAdminPassword(password: string): Promise<{
  passwordHash: string;
  salt: string;
}> {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return { passwordHash: derived.toString("hex"), salt };
}

export async function verifyAdminPassword(
  password: string,
  salt: string,
  expectedHashHex: string
): Promise<boolean> {
  try {
    const derived = (await scryptAsync(password, salt, 64)) as Buffer;
    const expected = Buffer.from(expectedHashHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function parseStoredAdminUsers(raw?: string | null): StoredAdminUser[] {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as StoredAdminUser[];
  } catch {
    return [];
  }
}

// Short 5-second cache for live staff session validation; immediately cleared on any mutation
const ADMIN_USERS_CACHE_TTL_MS = 5_000;
let adminUsersCache: { users: StoredAdminUser[]; expiresAt: number } | null = null;

export function invalidateAdminUsersCache(): void {
  adminUsersCache = null;
}

export async function listStoredAdminUsers(options?: {
  bypassCache?: boolean;
}): Promise<StoredAdminUser[]> {
  const now = Date.now();
  if (
    !options?.bypassCache &&
    adminUsersCache &&
    adminUsersCache.expiresAt > now
  ) {
    return adminUsersCache.users;
  }

  const setting = await prisma.systemSetting.findUnique({
    where: { key: ADMIN_USERS_SETTING_KEY },
    select: { value: true },
  });
  const users = parseStoredAdminUsers(setting?.value);
  adminUsersCache = {
    users,
    expiresAt: now + ADMIN_USERS_CACHE_TTL_MS,
  };
  return users;
}

export async function verifyAdminStaffCredentials(
  rawUsername: string,
  password: string
): Promise<StoredAdminUser | null> {
  const cleanUsername = normalizeAdminUsername(rawUsername);
  if (!cleanUsername || !password) return null;

  const users = await listStoredAdminUsers({ bypassCache: true });
  const candidate = users.find((u) => u.username === cleanUsername);
  if (!candidate || !candidate.isActive) {
    return null;
  }

  const ok = await verifyAdminPassword(
    password,
    candidate.salt,
    candidate.passwordHash
  );
  if (!ok) return null;

  // Update lastLoginAt atomically without blocking auth on transient failure
  try {
    await prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: ADMIN_USERS_SETTING_KEY },
        create: { key: ADMIN_USERS_SETTING_KEY, value: "[]" },
        update: {},
      });
      await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${ADMIN_USERS_SETTING_KEY} FOR UPDATE`;
      const row = await tx.systemSetting.findUnique({
        where: { key: ADMIN_USERS_SETTING_KEY },
        select: { value: true },
      });
      const list = parseStoredAdminUsers(row?.value);
      const updated = list.map((u) =>
        u.id === candidate.id ? { ...u, lastLoginAt: new Date().toISOString() } : u
      );
      await tx.systemSetting.update({
        where: { key: ADMIN_USERS_SETTING_KEY },
        data: { value: JSON.stringify(updated) },
      });
    });
    invalidateAdminUsersCache();
  } catch (err) {
    console.warn("[AdminUsers] Non-blocking lastLoginAt update error:", err);
  }

  return candidate;
}

export function hasAdminPermission(
  session: VerifiedAdminSession | null,
  required?: AdminPermission | AdminPermission[] | "SUPER_ADMIN"
): boolean {
  if (!session) return false;
  if (session.role === "SUPER_ADMIN") return true;
  if (!required) return true;
  if (required === "SUPER_ADMIN") return false;
  if (Array.isArray(required)) {
    return required.some((perm) => session.permissions.includes(perm));
  }
  return session.permissions.includes(required);
}

export function getDefaultAdminLandingPath(
  session: VerifiedAdminSession | null
): string {
  if (!session) return "/admin/login";
  if (session.role === "SUPER_ADMIN") return "/admin";
  if (session.permissions.includes("merchants:view")) return "/admin";
  if (session.permissions.includes("billing:manage")) return "/admin/billing";
  if (session.permissions.includes("stands:manage")) return "/admin/stands";
  if (session.permissions.includes("outreach:manage")) return "/admin/outreach";
  if (session.permissions.includes("automations:manage")) return "/admin/automations";
  if (session.permissions.includes("merchants:manage")) return "/admin/merchants/new";
  return "/admin/login";
}

/**
 * Resolves a live, revocation-checked admin session from a raw cookie token.
 * For STAFF users, verifies user.isActive && user.tokenVersion === token.tokenVersion live
 * and refreshes live permissions from DB so revocations take effect immediately.
 */
export async function resolveLiveAdminSession(
  token?: string | null
): Promise<VerifiedAdminSession | null> {
  if (!token) return null;
  ensureRuntimeEnvLoaded();
  const decoded = await verifyAdminToken(token);
  if (!decoded) return null;

  if (decoded.role === "SUPER_ADMIN") {
    return {
      ...decoded,
      permissions: [...ALL_ADMIN_PERMISSIONS],
    };
  }

  const users = await listStoredAdminUsers();
  const liveUser = users.find((u) => u.id === decoded.userId);
  if (
    !liveUser ||
    !liveUser.isActive ||
    liveUser.tokenVersion !== decoded.tokenVersion
  ) {
    return null;
  }

  return {
    username: liveUser.username,
    role: "STAFF",
    userId: liveUser.id,
    name: liveUser.name,
    permissions: sanitizeStaffPermissions(liveUser.permissions),
    tokenVersion: liveUser.tokenVersion,
    expiresAt: decoded.expiresAt,
  };
}

export function buildRevokedAdminResponse(
  message: string = "انتهت صلاحية الجلسة أو تم تعطيل الحساب"
): NextResponse {
  const response = NextResponse.json({ error: message }, { status: 401 });
  response.cookies.set({
    name: ADMIN_COOKIE_NAME,
    value: "",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return response;
}

/**
 * API route guard enforcing live authentication, tokenVersion revocation, and RBAC permission.
 */
export async function requireAdminAccess(
  req: NextRequest,
  required?: AdminPermission | AdminPermission[] | "SUPER_ADMIN"
): Promise<
  | { session: VerifiedAdminSession; response: null }
  | { session: null; response: NextResponse }
> {
  const token = req.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!token) {
    return {
      session: null,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const session = await resolveLiveAdminSession(token);
  if (!session) {
    return {
      session: null,
      response: buildRevokedAdminResponse(),
    };
  }

  if (!hasAdminPermission(session, required)) {
    return {
      session: null,
      response: NextResponse.json(
        { error: "غير مصرح: لا تملك الصلاحية لتنفيذ هذه العملية." },
        { status: 403 }
      ),
    };
  }

  return { session, response: null };
}

/**
 * Server Component session helper (reads HttpOnly cookie via next/headers).
 */
export async function getServerAdminSession(): Promise<VerifiedAdminSession | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE_NAME)?.value;
  return resolveLiveAdminSession(token);
}

/**
 * Server Component RBAC guard returning authorization status + safe landing path.
 */
export async function checkServerAdminAccess(
  required?: AdminPermission | AdminPermission[] | "SUPER_ADMIN"
): Promise<{
  session: VerifiedAdminSession | null;
  authorized: boolean;
  defaultPath: string;
}> {
  const session = await getServerAdminSession();
  const authorized = hasAdminPermission(session, required);
  return {
    session,
    authorized,
    defaultPath: getDefaultAdminLandingPath(session),
  };
}
