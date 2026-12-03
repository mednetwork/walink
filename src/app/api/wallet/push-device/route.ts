import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { readCustomerSessionFromRequest } from "@/lib/customer-session";
import {
  getNativePushProviderStatus,
  hashPushToken,
  type NativePushPlatform,
} from "@/lib/native-push";

export const dynamic = "force-dynamic";

function parsePlatform(val: unknown): NativePushPlatform | null {
  if (val === "ios" || val === "android") {
    return val;
  }
  return null;
}

function parseLocale(val: unknown): "ar" | "fr" | "es" {
  if (val === "fr" || val === "es") return val;
  return "ar";
}

function normalizeToken(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (trimmed.length < 32 || trimmed.length > 4096) {
    return null;
  }
  if (/[\r\n]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export async function GET(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session?.phone) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const devices = await prisma.nativePushDevice.findMany({
      where: { phone: session.phone },
      select: { platform: true, locale: true, lastActiveAt: true },
    });

    return NextResponse.json({
      registeredCount: devices.length,
      platforms: devices.map((d) => ({
        platform: d.platform,
        locale: d.locale,
        lastActiveAt: d.lastActiveAt,
      })),
      providers: getNativePushProviderStatus(),
    });
  } catch (error) {
    console.error("[WalletPushDevice] GET error:", error);
    return NextResponse.json(
      { error: "Failed to inspect push devices" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session?.phone) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      token?: unknown;
      platform?: unknown;
      locale?: unknown;
    };

    const platform = parsePlatform(body.platform);
    const token = normalizeToken(body.token);
    const locale = parseLocale(body.locale);

    if (!platform || !token) {
      return NextResponse.json(
        { error: "Invalid push device registration payload" },
        { status: 400 }
      );
    }

    const tokenHash = hashPushToken(token);
    const now = new Date();

    const saved = await prisma.nativePushDevice.upsert({
      where: { tokenHash },
      update: {
        phone: session.phone,
        platform,
        token,
        locale,
        lastActiveAt: now,
      },
      create: {
        phone: session.phone,
        platform,
        tokenHash,
        token,
        locale,
        lastActiveAt: now,
      },
      select: {
        id: true,
        platform: true,
        locale: true,
        lastActiveAt: true,
      },
    });

    return NextResponse.json({
      success: true,
      device: saved,
    });
  } catch (error) {
    console.error("[WalletPushDevice] POST error:", error);
    return NextResponse.json(
      { error: "Failed to register push device" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session?.phone) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let rawToken: unknown = req.nextUrl.searchParams.get("token");
    if (!rawToken) {
      const body = (await req.json().catch(() => ({}))) as { token?: unknown };
      rawToken = body.token;
    }

    const token = normalizeToken(rawToken);
    if (!token) {
      return NextResponse.json(
        { error: "Missing or invalid token" },
        { status: 400 }
      );
    }

    const tokenHash = hashPushToken(token);
    const deleted = await prisma.nativePushDevice.deleteMany({
      where: {
        tokenHash,
        phone: session.phone,
      },
    });

    return NextResponse.json({
      success: true,
      removed: deleted.count,
    });
  } catch (error) {
    console.error("[WalletPushDevice] DELETE error:", error);
    return NextResponse.json(
      { error: "Failed to unregister push device" },
      { status: 500 }
    );
  }
}
