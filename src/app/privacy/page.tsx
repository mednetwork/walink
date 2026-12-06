import type { Metadata } from "next";
import PrivacyPolicyClient from "@/components/PrivacyPolicyClient";

export const metadata: Metadata = {
  title: "سياسة الخصوصية وحماية المعطيات الشخصية | Walink.ma",
  description:
    "سياسة الخصوصية الرسمية لمنصة Walink وتطبيق Walink Wallet (iOS و Android). التزام تام بحماية البيانات الشخصية وفق القانون المغربي 09-08 ومعايير Apple Wallet و Google Wallet.",
  alternates: {
    canonical: "https://walink.ma/privacy",
  },
};

export default function PrivacyPage() {
  return <PrivacyPolicyClient />;
}
