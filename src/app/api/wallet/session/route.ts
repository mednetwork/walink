import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  CUSTOMER_COOKIE_NAME,
  buildCustomerCookieOptions,
  ensureCustomerIdentity,
  loadCustomerWalletPayload,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import {
  checkJoinLookupRateLimit,
  ensureMerchantDailySalt,
  verifyDailyStampCode,
} from "@/lib/daily-stamp-code";
import { isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface LockedCustomerPinRow {
  id: string;
  failedPinAttempts: number;
  pinLockedUntil: Date | string | null;
}

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0]?.trim() || "unknown";
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      mode?: string;
      passSerial?: string;
      phone?: string;
      pin?: string;
      dailyCode?: string;
    };

    const hostHeader = req.headers.get("host");

    // 1. Silent Bootstrap Mode from a valid unguessable passSerial (/pass/[serial])
    if (body.mode === "bootstrap") {
      const serial = typeof body.passSerial === "string" ? body.passSerial.trim() : "";
      if (!serial || serial.length < 6 || serial.length > 64) {
        return NextResponse.json({ error: "رمز البطاقة غير صالح" }, { status: 400 });
      }

      const customer = await prisma.customer.findUnique({
        where: { passSerial: serial },
        select: { phone: true, name: true, passSerial: true },
      });

      if (!customer) {
        return NextResponse.json({ error: "البطاقة غير موجودة" }, { status: 404 });
      }

      const identity = await ensureCustomerIdentity({
        phone: customer.phone,
        name: customer.name,
        defaultPassSerial: customer.passSerial,
      });

      const res = NextResponse.json({
        success: true,
        defaultPassSerial: identity.defaultPassSerial || customer.passSerial,
        referralCode: identity.referralCode,
      });

      await setCustomerSessionCookie(res, customer.phone, hostHeader);
      return res;
    }

    // 2. Phone + Store Cashier Daily Code Unlock Mode on /wallet
    const rateLimit = checkJoinLookupRateLimit(getClientIp(req), "wallet-unlock");
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `تم إجراء محاولات كثيرة. يرجى الانتظار ${rateLimit.retryAfterMinutes} دقيقة.`,
          locked: true,
          minutesLeft: rateLimit.retryAfterMinutes,
        },
        { status: 423 }
      );
    }

    const normalizedPhone = normalizeMoroccanPhone(String(body.phone || ""));
    const cleanCode = String(body.dailyCode || body.pin || "").trim();

    if (!isValidMoroccanPhone(normalizedPhone)) {
      return NextResponse.json(
        { error: "يرجى إدخال رقم هاتف مغربي صحيح" },
        { status: 400 }
      );
    }

    if (!/^\d{4}$/.test(cleanCode)) {
      return NextResponse.json(
        { error: "يرجى إدخال كود اليوم المكون من 4 أرقام من الكاشير" },
        { status: 400 }
      );
    }

    const customerStores = await prisma.customer.findMany({
      where: {
        phone: normalizedPhone,
        merchant: { isActive: true },
      },
      select: {
        merchantId: true,
        merchant: {
          select: {
            id: true,
            slug: true,
            selfStampDailySalt: true,
          },
        },
      },
    });

    if (customerStores.length === 0) {
      return NextResponse.json(
        { error: "لا توجد بطاقة مسجلة بهذا الرقم" },
        { status: 404 }
      );
    }

    const uniqueMerchants = new Map<
      string,
      { id: string; slug: string; selfStampDailySalt: string | null }
    >();
    for (const row of customerStores) {
      if (!uniqueMerchants.has(row.merchant.id)) {
        uniqueMerchants.set(row.merchant.id, row.merchant);
      }
    }

    const merchantSalts = await Promise.all(
      Array.from(uniqueMerchants.values()).map(async (m) => ({
        merchantId: m.id,
        salt: await ensureMerchantDailySalt(m.id, m.selfStampDailySalt, m.slug),
      }))
    );

    const lockResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedCustomerPinRow[]>`
        SELECT id, failedPinAttempts, pinLockedUntil
        FROM Customer
        WHERE phone = ${normalizedPhone}
        FOR UPDATE
      `;

      if (!rows || rows.length === 0) {
        return { status: "not_found" as const };
      }

      const now = new Date();
      let maxLockUntil: Date | null = null;
      let maxFailedAttempts = 0;

      for (const row of rows) {
        if (row.pinLockedUntil) {
          const dt = new Date(row.pinLockedUntil);
          if (dt > now && (!maxLockUntil || dt > maxLockUntil)) {
            maxLockUntil = dt;
          }
        }
        if (row.failedPinAttempts > maxFailedAttempts) {
          maxFailedAttempts = row.failedPinAttempts;
        }
      }

      if (maxLockUntil) {
        const minutesLeft = Math.max(
          1,
          Math.ceil((maxLockUntil.getTime() - now.getTime()) / 60_000)
        );
        return { status: "locked" as const, minutesLeft };
      }

      const matched = merchantSalts.some(({ merchantId, salt }) =>
        verifyDailyStampCode(cleanCode, merchantId, salt)
      );

      if (!matched) {
        const nextAttempts = maxFailedAttempts + 1;
        if (nextAttempts >= 5) {
          const lockedUntil = new Date(now.getTime() + 15 * 60 * 1000);
          await tx.customer.updateMany({
            where: { phone: normalizedPhone },
            data: {
              failedPinAttempts: 0,
              pinLockedUntil: lockedUntil,
            },
          });
          return { status: "newly_locked" as const, minutesLeft: 15 };
        }

        await tx.customer.updateMany({
          where: { phone: normalizedPhone },
          data: { failedPinAttempts: nextAttempts },
        });
        return {
          status: "wrong_pin" as const,
          attemptsRemaining: 5 - nextAttempts,
        };
      }

      await tx.customer.updateMany({
        where: { phone: normalizedPhone },
        data: {
          failedPinAttempts: 0,
          pinLockedUntil: null,
        },
      });

      return { status: "ok" as const };
    });

    if (lockResult.status === "not_found") {
      return NextResponse.json(
        { error: "لا توجد بطاقة مسجلة بهذا الرقم" },
        { status: 404 }
      );
    }

    if (lockResult.status === "locked" || lockResult.status === "newly_locked") {
      return NextResponse.json(
        {
          error: `تم قفل محاولات الاسترجاع مؤقتاً لمدة ${lockResult.minutesLeft} دقيقة. يرجى طلب مساعدة الكاشير في المتجر.`,
          locked: true,
          minutesLeft: lockResult.minutesLeft,
        },
        { status: 423 }
      );
    }

    if (lockResult.status === "wrong_pin") {
      return NextResponse.json(
        {
          error: `كود اليوم غير صحيح (تبقى ${lockResult.attemptsRemaining} محاولات). اطلب الكود الصحيح من الكاشير في المتجر.`,
          attemptsRemaining: lockResult.attemptsRemaining,
        },
        { status: 401 }
      );
    }

    const wallet = await loadCustomerWalletPayload(normalizedPhone, {
      ensureForExistingCards: true,
    });

    const res = NextResponse.json({
      success: true,
      identity: wallet?.identity ?? null,
      cards: wallet?.cards ?? [],
    });

    await setCustomerSessionCookie(res, normalizedPhone, hostHeader);
    return res;
  } catch (error) {
    console.error("Wallet session POST error:", error);
    return NextResponse.json(
      { error: "تعذر فتح جلسة المحفظة" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const opts = buildCustomerCookieOptions(req.headers.get("host"));
  const res = NextResponse.json({ success: true });
  res.cookies.set(CUSTOMER_COOKIE_NAME, "", {
    ...opts,
    maxAge: 0,
  });
  return res;
}
