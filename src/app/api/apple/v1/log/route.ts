import { NextRequest, NextResponse } from "next/server";

const MAX_LOG_PAYLOAD_BYTES = 4096;

function sanitizeLogText(input: string): string {
  return input.replace(/[\u0000-\u001F\u007F]/g, " ").slice(0, 1024);
}

export async function POST(req: NextRequest) {
  try {
    const rawText = await req.text();
    if (rawText.length > MAX_LOG_PAYLOAD_BYTES) {
      return NextResponse.json({ success: false, error: "Payload too large" }, { status: 413 });
    }
    const safeLine = sanitizeLogText(rawText);
    console.log("Apple Wallet PassKit Diagnostic Log:", safeLine);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Apple log handling error:", error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}

