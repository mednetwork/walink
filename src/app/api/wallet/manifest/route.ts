import { NextResponse } from "next/server";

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

export async function GET() {
  const manifestData = {
    name: "بطاقاتي • Walink",
    short_name: "بطاقاتي",
    description: "محفظة بطاقات الوفاء الرقمية في متاجر Walink",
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
}
