import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { parseAppleDeviceToken } from "@/lib/apple-wallet";
import { timingSafeCompare } from "@/lib/daily-stamp-code";

export async function GET(
  req: NextRequest,
  {
    params,
  }: {
    params: {
      deviceLibraryId: string;
      passTypeId: string;
    };
  }
) {
  try {
    const cleanDeviceId = (params.deviceLibraryId || "").trim();
    if (!cleanDeviceId || cleanDeviceId.length < 8) {
      return new NextResponse(null, { status: 204 });
    }

    const { searchParams } = new URL(req.url);
    const passesUpdatedSince = searchParams.get("passesUpdatedSince");

    // Query candidates with active Apple registrations, then filter strictly to matching deviceLibraryId
    const queryWhere: Record<string, unknown> = {
      applePushToken: { not: null },
    };

    if (passesUpdatedSince) {
      let sinceDate: Date | null = null;
      if (/^\d+$/.test(passesUpdatedSince)) {
        const num = Number(passesUpdatedSince);
        sinceDate = new Date(num > 1e11 ? num : num * 1000);
      } else {
        const d = new Date(passesUpdatedSince);
        if (!isNaN(d.getTime())) sinceDate = d;
      }
      if (sinceDate && !isNaN(sinceDate.getTime())) {
        queryWhere.updatedAt = { gt: sinceDate };
      }
    }

    const candidates = await prisma.customer.findMany({
      where: queryWhere,
      select: { passSerial: true, applePushToken: true, updatedAt: true },
    });

    const customers = candidates.filter((c) => {
      const parsed = parseAppleDeviceToken(c.applePushToken);
      return Boolean(
        parsed?.deviceLibraryId &&
          timingSafeCompare(parsed.deviceLibraryId, cleanDeviceId)
      );
    });

    if (customers.length === 0) {
      return new NextResponse(null, { status: 204 });
    }

    const serialNumbers = customers.map((c) => c.passSerial);
    const latestDate = customers.reduce(
      (max, c) => (c.updatedAt > max ? c.updatedAt : max),
      new Date(0)
    );

    return NextResponse.json({
      lastUpdated: latestDate.toISOString(),
      serialNumbers,
    });
  } catch (error: unknown) {
    console.error("Apple Wallet device passes query error:", error);
    return NextResponse.json({ error: "Failed to query device passes" }, { status: 500 });
  }
}

