import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE_NAME,
  ALL_ADMIN_PERMISSIONS,
  SESSION_DURATION_SECONDS,
  checkRateLimit,
  recordFailedAttempt,
  resetFailedAttempts,
  createAdminToken,
  type VerifiedAdminSession,
} from "@/lib/auth";
import { timingSafeCompare } from "@/lib/daily-stamp-code";
import { ensureRuntimeEnvLoaded } from "@/lib/runtime-env";
import {
  getDefaultAdminLandingPath,
  sanitizeStaffPermissions,
  verifyAdminStaffCredentials,
} from "@/lib/admin-users";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    ensureRuntimeEnvLoaded();
    const forwarded = req.headers.get("x-forwarded-for");
    const ip = forwarded ? forwarded.split(",")[0].trim() : "127.0.0.1";

    // 1. Rate Limiting Check
    const rateCheck = checkRateLimit(ip);
    if (!rateCheck.allowed) {
      return NextResponse.json(
        {
          error: "تم تجاوز الحد الأقصى للمحاولات الخاطئة. الحساب مقفل مؤقتاً لحمايته.",
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        },
        { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSeconds) } }
      );
    }

    // 2. Parse payload
    const body = (await req.json().catch(() => ({}))) as {
      username?: unknown;
      password?: unknown;
      remember?: unknown;
    };
    const rawUsername = typeof body.username === "string" ? body.username.trim() : "";
    const rawPassword = typeof body.password === "string" ? body.password : "";
    const remember = Boolean(body.remember);

    if (!rawUsername || !rawPassword) {
      return NextResponse.json(
        { error: "يرجى إدخال اسم المستخدم وكلمة المرور كاملين." },
        { status: 400 }
      );
    }

    const expectedUser = process.env.ADMIN_USERNAME?.trim();
    const expectedPass = process.env.ADMIN_PASSWORD;
    const sessionSecret = process.env.ADMIN_SESSION_SECRET?.trim();

    if (!expectedUser || !expectedPass || !sessionSecret) {
      console.error(
        "[AdminAuth] Missing ADMIN_USERNAME, ADMIN_PASSWORD, or ADMIN_SESSION_SECRET."
      );
      return NextResponse.json(
        { error: "إعدادات مصادقة المشرف غير مكتملة على الخادم." },
        { status: 503 }
      );
    }

    // 3a. Verify Primary Super Admin credentials first
    const isSuperAdmin =
      timingSafeCompare(rawUsername, expectedUser) &&
      timingSafeCompare(rawPassword, expectedPass);

    let token: string | null = null;
    let sessionForLanding: VerifiedAdminSession | null = null;

    if (isSuperAdmin) {
      token = await createAdminToken({
        username: expectedUser,
        role: "SUPER_ADMIN",
        userId: "root",
        name: "Super Admin",
        permissions: [...ALL_ADMIN_PERMISSIONS],
        tokenVersion: 1,
      });
      sessionForLanding = {
        username: expectedUser,
        role: "SUPER_ADMIN",
        userId: "root",
        name: "Super Admin",
        permissions: [...ALL_ADMIN_PERMISSIONS],
        tokenVersion: 1,
        expiresAt: Date.now() + SESSION_DURATION_SECONDS * 1000,
      };
    } else {
      // 3b. Verify RBAC Staff User from SystemSetting (scrypt salted hash + isActive check)
      const staffUser = await verifyAdminStaffCredentials(rawUsername, rawPassword);
      if (staffUser) {
        const cleanPerms = sanitizeStaffPermissions(staffUser.permissions);
        token = await createAdminToken({
          username: staffUser.username,
          role: "STAFF",
          userId: staffUser.id,
          name: staffUser.name,
          permissions: cleanPerms,
          tokenVersion: staffUser.tokenVersion,
        });
        sessionForLanding = {
          username: staffUser.username,
          role: "STAFF",
          userId: staffUser.id,
          name: staffUser.name,
          permissions: cleanPerms,
          tokenVersion: staffUser.tokenVersion,
          expiresAt: Date.now() + SESSION_DURATION_SECONDS * 1000,
        };
      }
    }

    if (!token || !sessionForLanding) {
      const attemptResult = recordFailedAttempt(ip);
      if (attemptResult.locked) {
        return NextResponse.json(
          {
            error:
              "بيانات الدخول غير صحيحة. تم قفل الحساب مؤقتاً لمدة 15 دقيقة بعد 5 محاولات خاطئة.",
            locked: true,
            retryAfterSeconds: attemptResult.retryAfterSeconds,
          },
          { status: 429 }
        );
      }

      return NextResponse.json(
        {
          error: `بيانات الدخول غير صحيحة. المحاولات المتبقية: ${attemptResult.remainingAttempts}`,
          remainingAttempts: attemptResult.remainingAttempts,
        },
        { status: 401 }
      );
    }

    // 4. Success: Reset rate limits
    resetFailedAttempts(ip);

    const defaultPath = getDefaultAdminLandingPath(sessionForLanding);
    const maxAge = remember ? SESSION_DURATION_SECONDS : 24 * 60 * 60;
    const isProduction = process.env.NODE_ENV === "production";

    const response = NextResponse.json({
      success: true,
      message: "تم تسجيل الدخول بنجاح",
      role: sessionForLanding.role,
      name: sessionForLanding.name,
      permissions: sessionForLanding.permissions,
      defaultPath,
    });

    response.cookies.set({
      name: ADMIN_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: isProduction,
      sameSite: "strict",
      path: "/",
      maxAge,
    });

    return response;
  } catch (error) {
    console.error("Admin Login Error:", error);
    return NextResponse.json(
      { error: "حدث خطأ غير متوقع أثناء تسجيل الدخول." },
      { status: 500 }
    );
  }
}
