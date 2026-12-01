import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  CUSTOMER_COOKIE_NAME,
  buildCustomerCookieOptions,
  ensureCustomerIdentity,
  loadCustomerWalletPayload,
  setCustomerSessionCookie,
} from "@/lib/customer-session";
import { isValidMoroccanPhone, normalizeMoroccanPhone } from "@/lib/utils";

export const dynamic = "force-dynamic";

interface LockedCustomerPinRow {
  id: string;
  securityPin: string;
  failedPinAttempts: number;
  pinLockedUntil: Date | string | null;
}

function timingSafePinMatch(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      mode?: string;
      passSerial?: string;
      phone?: string;
      pin?: string;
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

    // 2. Phone + 4-digit PIN Unlock Mode on /wallet
    const normalizedPhone = normalizeMoroccanPhone(String(body.phone || ""));
    const cleanPin = String(body.pin || "").trim();

    if (!isValidMoroccanPhone(normalizedPhone)) {
      return NextResponse.json(
        { error: "يرجى إدخال رقم هاتف مغربي صحيح" },
        { status: 400 }
      );
    }

    if (!/^\d{4}$/.test(cleanPin)) {
      return NextResponse.json(
        { error: "رمز الأمان يجب أن يتكون من 4 أرقام" },
        { status: 400 }
      );
    }

    const lockResult = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<LockedCustomerPinRow[]>`
        SELECT id, securityPin, failedPinAttempts, pinLockedUntil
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

      const matched = rows.some((row) =>
        timingSafePinMatch(String(row.securityPin || ""), cleanPin)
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
          error: `تم قفل الدخول مؤقتاً بسبب محاولات خاطئة. حاول بعد ${lockResult.minutesLeft} دقيقة.`,
          locked: true,
          minutesLeft: lockResult.minutesLeft,
        },
        { status: 429 }
      );
    }

    if (lockResult.status === "wrong_pin") {
      return NextResponse.json(
        {
          error: `رمز الأمان غير صحيح (تبقى ${lockResult.attemptsRemaining} محاولات)`,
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
