import { promises as fs } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const SW_HEADERS = {
  "Content-Type": "application/javascript; charset=utf-8",
  "Cache-Control": "private, no-cache, no-store, must-revalidate",
  "Service-Worker-Allowed": "/",
};

export async function GET() {
  try {
    const swPath = path.join(process.cwd(), "public", "sw.js");
    const source = await fs.readFile(swPath, "utf8");
    return new NextResponse(source, {
      status: 200,
      headers: SW_HEADERS,
    });
  } catch (error) {
    console.error("Failed to serve /api/sw:", error);
    return new NextResponse("// Service worker unavailable", {
      status: 500,
      headers: SW_HEADERS,
    });
  }
}
