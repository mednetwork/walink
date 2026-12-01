import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  ensureCustomerIdentity,
  readCustomerSessionFromRequest,
} from "@/lib/customer-session";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session) {
      return NextResponse.json({ error: "غير مصرح" }, { status: 401 });
    }

    const body = (await req.json()) as { passSerial?: string };
    const passSerial = typeof body.passSerial === "string" ? body.passSerial.trim() : "";
    if (!passSerial) {
      return NextResponse.json({ error: "رمز البطاقة مطلوب" }, { status: 400 });
    }

    const ownedCard = await prisma.customer.findFirst({
      where: {
        passSerial,
        phone: session.phone,
      },
      select: { id: true, name: true, passSerial: true },
    });

    if (!ownedCard) {
      return NextResponse.json(
        { error: "البطاقة غير موجودة في محفظتك" },
        { status: 404 }
      );
    }

    await ensureCustomerIdentity({
      phone: session.phone,
      name: ownedCard.name,
    });

    await prisma.customerIdentity.update({
      where: { phone: session.phone },
      data: { defaultPassSerial: ownedCard.passSerial },
    });

    return NextResponse.json({
      success: true,
      defaultPassSerial: ownedCard.passSerial,
    });
  } catch (error) {
    console.error("Wallet default PATCH error:", error);
    return NextResponse.json(
      { error: "تعذر تعيين البطاقة الرئيسية" },
      { status: 500 }
    );
  }
}
