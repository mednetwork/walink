import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";

export const dynamic = "force-dynamic";

const MANIFEST_HEADERS = {
  "Content-Type": "application/manifest+json; charset=utf-8",
  "Cache-Control": "private, no-cache, no-store, must-revalidate",
  "Vary": "Referer, Host",
};

const STANDARD_ICONS = [
  {
    src: "/icon-192.png?v=2",
    sizes: "192x192",
    type: "image/png",
    purpose: "any",
  },
  {
    src: "/icon-192.png?v=2",
    sizes: "192x192",
    type: "image/png",
    purpose: "maskable",
  },
  {
    src: "/icon-512.png?v=2",
    sizes: "512x512",
    type: "image/png",
    purpose: "any",
  },
  {
    src: "/icon-512.png?v=2",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  },
  {
    src: "/icon.svg?v=2",
    sizes: "any",
    type: "image/svg+xml",
    purpose: "any",
  },
  {
    src: "/favicon.ico?v=2",
    sizes: "32x32 48x48",
    type: "image/x-icon",
  },
];

export async function GET(
  _req: NextRequest,
  { params }: { params: { serial: string } }
) {
  try {
    const { serial } = params;

    const customer = await prisma.customer.findUnique({
      where: { passSerial: serial },
      select: {
        name: true,
        memberCode: true,
        merchant: {
          select: {
            name: true,
            city: true,
            primaryColor: true,
          },
        },
      },
    });

    if (!customer) {
      return NextResponse.json({ error: "Pass not found" }, { status: 404 });
    }

    const manifestData = {
      name: "بطاقاتي • Walink",
      short_name: "بطاقاتي",
      description: `محفظة بطاقات الوفاء الرقمية — ${customer.merchant.name || "Walink"}`,
      start_url: "/wallet",
      scope: "/",
      id: "/wallet",
      display: "standalone",
      orientation: "portrait",
      background_color: "#EFEAE4",
      theme_color: "#F85B04",
      dir: "rtl",
      lang: "ar",
      prefer_related_applications: false,
      icons: STANDARD_ICONS,
    };

    return new NextResponse(JSON.stringify(manifestData, null, 2), {
      status: 200,
      headers: MANIFEST_HEADERS,
    });
  } catch (error) {
    console.error("Error generating dynamic manifest:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
