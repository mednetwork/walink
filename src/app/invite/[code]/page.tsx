import { notFound } from "next/navigation";
import prisma from "@/lib/prisma";
import UniversalInviteClient from "@/components/UniversalInviteClient";

export const dynamic = "force-dynamic";

export default async function UniversalInvitePage({
  params,
}: {
  params: { code: string };
}) {
  const cleanCode = decodeURIComponent(params.code || "").trim().toUpperCase();
  if (!cleanCode || cleanCode.length < 4 || cleanCode.length > 24) {
    notFound();
  }

  // Strictly verify existence ONLY — never query or pass store names, logos, or counts (Stealth Privacy)
  const identity = await prisma.customerIdentity.findUnique({
    where: { referralCode: cleanCode },
    select: { id: true },
  });

  if (!identity) {
    notFound();
  }

  return <UniversalInviteClient code={cleanCode} />;
}
