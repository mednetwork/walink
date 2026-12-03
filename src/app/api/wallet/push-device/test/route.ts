import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { readCustomerSessionFromRequest } from "@/lib/customer-session";
import {
  dispatchNativePushBatch,
  getNativePushProviderStatus,
} from "@/lib/native-push";

export const dynamic = "force-dynamic";

const TEST_PUSH_WINDOW_MS = 5 * 60 * 1000;
const TEST_PUSH_MAX_PER_WINDOW = 5;

interface RateEntry {
  count: number;
  windowStart: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __walinkNativePushTestRateMap: Map<string, RateEntry> | undefined;
}

const rateMap =
  globalThis.__walinkNativePushTestRateMap ?? new Map<string, RateEntry>();

if (!globalThis.__walinkNativePushTestRateMap) {
  globalThis.__walinkNativePushTestRateMap = rateMap;
}

function checkTestPushRateLimit(phone: string): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const entry = rateMap.get(phone);
  if (!entry || now - entry.windowStart > TEST_PUSH_WINDOW_MS) {
    rateMap.set(phone, { count: 1, windowStart: now });
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (entry.count >= TEST_PUSH_MAX_PER_WINDOW) {
    const remainingMs = TEST_PUSH_WINDOW_MS - (now - entry.windowStart);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(remainingMs / 1000)),
    };
  }
  entry.count += 1;
  rateMap.set(phone, entry);
  return { allowed: true, retryAfterSeconds: 0 };
}

export async function POST(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session?.phone) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rate = checkTestPushRateLimit(session.phone);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          error: "Too many test push requests. Please wait before retrying.",
          retryAfterSeconds: rate.retryAfterSeconds,
        },
        { status: 429 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as { lang?: unknown };
    const lang: "ar" | "fr" | "es" =
      body.lang === "fr" || body.lang === "es" ? body.lang : "ar";

    const devicesCount = await prisma.nativePushDevice.count({
      where: { phone: session.phone },
    });

    const providers = getNativePushProviderStatus();
    const copy =
      lang === "fr"
        ? {
            title: "Walink • Test notification",
            body: "Vos notifications mobiles fonctionnent parfaitement sur cet appareil.",
          }
        : lang === "es"
          ? {
              title: "Walink • Prueba de notificación",
              body: "Tus notificaciones móviles funcionan correctamente en este dispositivo.",
            }
          : {
              title: "Walink • إشعار تجريبي",
              body: "الإشعارات تعمل بنجاح على هذا الهاتف!",
            };

    const result = await dispatchNativePushBatch([
      {
        phone: session.phone,
        payload: {
          title: copy.title,
          body: copy.body,
          url: "/wallet",
          tag: "walink-test-push",
        },
      },
    ]);

    return NextResponse.json({
      success: true,
      registeredDevices: devicesCount,
      providers,
      delivery: result,
    });
  } catch (error) {
    console.error("[WalletPushDeviceTest] POST error:", error);
    return NextResponse.json(
      { error: "Failed to run test push" },
      { status: 500 }
    );
  }
}
