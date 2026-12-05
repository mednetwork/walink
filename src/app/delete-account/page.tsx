import type { Metadata } from "next";
import DeleteAccountClient from "@/components/DeleteAccountClient";

export const metadata: Metadata = {
  title: "Account & Data Deletion Request — Walink Wallet | Walink.ma",
  description:
    "Request permanent deletion of your Walink Wallet (ma.walink.wallet) account and all associated loyalty cards, stamps, points, and transaction data.",
  alternates: {
    canonical: "https://walink.ma/delete-account",
  },
};

export default function DeleteAccountPage() {
  return <DeleteAccountClient />;
}
