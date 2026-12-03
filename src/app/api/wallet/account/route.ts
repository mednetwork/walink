import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  CUSTOMER_COOKIE_NAME,
  buildCustomerCookieOptions,
  readCustomerSessionFromRequest,
} from "@/lib/customer-session";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/wallet/account
 * Permanently deletes the authenticated customer's wallet identity, cards,
 * transactions, and notifications in strict foreign-key order (App Store 5.1.1(v)).
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session?.phone) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    await prisma.$transaction(async (tx) => {
      const cards = await tx.customer.findMany({
        where: { phone: session.phone },
        select: { id: true },
      });
      const customerIds = cards.map((c) => c.id);

      if (customerIds.length > 0) {
        await tx.notification.deleteMany({
          where: { customerId: { in: customerIds } },
        });
        await tx.transaction.deleteMany({
          where: { customerId: { in: customerIds } },
        });
        await tx.customer.deleteMany({
          where: { id: { in: customerIds } },
        });
      }

      await tx.nativePushDevice.deleteMany({
        where: { phone: session.phone },
      });

      await tx.customerIdentity.deleteMany({
        where: { phone: session.phone },
      });
    });

    const opts = buildCustomerCookieOptions(req.headers.get("host"));
    const res = NextResponse.json({ success: true });
    res.cookies.set(CUSTOMER_COOKIE_NAME, "", {
      ...opts,
      maxAge: 0,
    });
    return res;
  } catch (error) {
    console.error("[WalletAccount] DELETE error:", error);
    return NextResponse.json(
      { error: "تعذر حذف الحساب حالياً، يرجى المحاولة لاحقاً" },
      { status: 500 }
    );
  }
}
