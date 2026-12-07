import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  parseAppleDeviceToken,
  serializeAppleDeviceToken,
  verifyApplePassAuthToken,
} from "@/lib/apple-wallet";

export async function POST(
  req: NextRequest,
  {
    params,
  }: {
    params: {
      deviceLibraryId: string;
      passTypeId: string;
      serialNumber: string;
    };
  }
) {
  try {
    const { deviceLibraryId, serialNumber } = params;
    const authHeader = req.headers.get("authorization");

    const customer = await prisma.customer.findUnique({
      where: { passSerial: serialNumber },
    });

    if (!customer) {
      return NextResponse.json({ error: "Pass not found" }, { status: 404 });
    }

    if (!verifyApplePassAuthToken(customer.passSerial, authHeader)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as { pushToken?: unknown };
    const pushToken =
      typeof body.pushToken === "string" ? body.pushToken.trim() : "";

    if (!/^[a-fA-F0-9]{64,256}$/.test(pushToken)) {
      return NextResponse.json(
        { error: "Invalid APNs push token format" },
        { status: 400 }
      );
    }

    const isFirstTime = !customer.applePushToken;

    await prisma.customer.update({
      where: { id: customer.id },
      data: {
        applePushToken: serializeAppleDeviceToken(deviceLibraryId, pushToken),
        walletType: "APPLE",
      },
    });

    return NextResponse.json(
      { success: true, message: "Device registered for Apple Wallet updates" },
      { status: isFirstTime ? 201 : 200 }
    );
  } catch (error: unknown) {
    console.error("Apple Wallet registration error:", error);
    return NextResponse.json({ error: "Registration failed" }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  {
    params,
  }: {
    params: {
      deviceLibraryId: string;
      passTypeId: string;
      serialNumber: string;
    };
  }
) {
  try {
    const { deviceLibraryId, serialNumber } = params;
    const authHeader = req.headers.get("authorization");

    const customer = await prisma.customer.findUnique({
      where: { passSerial: serialNumber },
    });

    if (!customer) {
      return NextResponse.json({ error: "Pass not found" }, { status: 404 });
    }

    if (!verifyApplePassAuthToken(customer.passSerial, authHeader)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const existingRecord = parseAppleDeviceToken(customer.applePushToken);
    if (
      !existingRecord?.deviceLibraryId ||
      existingRecord.deviceLibraryId === deviceLibraryId.trim()
    ) {
      await prisma.customer.update({
        where: { id: customer.id },
        data: {
          applePushToken: null,
        },
      });
    }

    return NextResponse.json({ success: true, message: "Device unregistered" }, { status: 200 });
  } catch (error: unknown) {
    console.error("Apple Wallet unregistration error:", error);
    return NextResponse.json({ error: "Unregistration failed" }, { status: 500 });
  }
}
