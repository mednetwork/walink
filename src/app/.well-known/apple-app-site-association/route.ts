import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const teamId = (process.env.APPLE_TEAM_ID || "ZNM6JZ2DD4").trim();
  const appId = `${teamId}.ma.walink.wallet`;

  const payload = {
    applinks: {
      apps: [],
      details: [
        {
          appID: appId,
          appIDs: [appId],
          paths: [
            "/wallet",
            "/wallet/*",
            "/pass/*",
            "/join/*",
            "/invite/*",
            "/stamp/*",
            "/s/*",
          ],
          components: [
            { "/": "/wallet" },
            { "/": "/wallet/*" },
            { "/": "/pass/*" },
            { "/": "/join/*" },
            { "/": "/invite/*" },
            { "/": "/stamp/*" },
            { "/": "/s/*" },
          ],
        },
      ],
    },
    webcredentials: {
      apps: [appId],
    },
  };

  return NextResponse.json(payload, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
    },
  });
}
