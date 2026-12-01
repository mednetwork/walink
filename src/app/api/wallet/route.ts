import { NextRequest, NextResponse } from "next/server";
import {
  loadCustomerWalletPayload,
  readCustomerSessionFromRequest,
} from "@/lib/customer-session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const session = await readCustomerSessionFromRequest(req);
    if (!session) {
      return NextResponse.json(
        { error: "انتهت صلاحية الجلسة أو لم يتم تسجيل الدخول" },
        { status: 401 }
      );
    }

    const wallet = await loadCustomerWalletPayload(session.phone, {
      ensureForExistingCards: true,
    });

    if (!wallet) {
      return NextResponse.json(
        { error: "لم يتم العثور على محفظة مرتبطة بهذا الحساب" },
        { status: 404 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        identity: wallet.identity,
        cards: wallet.cards,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
        },
      }
    );
  } catch (error) {
    console.error("Wallet GET error:", error);
    return NextResponse.json(
      { error: "تعذر تحميل بيانات المحفظة" },
      { status: 500 }
    );
  }
}
