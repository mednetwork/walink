import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { readCustomerSessionFromRequest } from "@/lib/customer-session";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { serial: string } }
) {
  try {
    const { serial } = params;
    const customer = await prisma.customer.findUnique({
      where: { passSerial: serial },
      select: { id: true, phone: true, merchantId: true },
    });

    if (!customer) {
      return NextResponse.json(
        { error: "البطاقة غير موجودة" },
        { status: 404 }
      );
    }

    const session = await readCustomerSessionFromRequest(req);
    if (!session?.phone) {
      return NextResponse.json(
        { error: "غير مصرح بتحديث حالة الإشعارات" },
        { status: 401 }
      );
    }
    if (session.phone !== customer.phone) {
      return NextResponse.json(
        { error: "غير مصرح بالوصول إلى إشعارات هذه البطاقة" },
        { status: 403 }
      );
    }

    // Update ONLY personal customer notifications; never mutate shared broadcasts (customerId: null)
    const updated = await prisma.notification.updateMany({
      where: {
        merchantId: customer.merchantId,
        customerId: customer.id,
        isRead: false,
      },
      data: {
        isRead: true,
      },
    });

    return NextResponse.json({
      success: true,
      markedRead: updated.count,
    });
  } catch (error: unknown) {
    console.error("[PassNotificationsRead] POST error:", error);
    return NextResponse.json(
      { error: "تعذر تحديث حالة قراءة الإشعارات" },
      { status: 500 }
    );
  }
}
