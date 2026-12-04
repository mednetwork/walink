import { NextResponse } from "next/server";
import { ensureRuntimeEnvLoaded } from "@/lib/runtime-env";

export const dynamic = "force-dynamic";

export async function GET() {
  ensureRuntimeEnvLoaded();
  const rawFingerprints = (
    process.env.ANDROID_APP_LINK_SHA256_FINGERPRINTS || ""
  )
    .split(",")
    .map((fp) => fp.trim().toUpperCase())
    .filter((fp) => /^[0-9A-F:]{64,95}$/.test(fp));

  const payload =
    rawFingerprints.length > 0
      ? [
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: {
              namespace: "android_app",
              package_name: "ma.walink.wallet",
              sha256_cert_fingerprints: rawFingerprints,
            },
          },
        ]
      : [];

  return NextResponse.json(payload, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
    },
  });
}
