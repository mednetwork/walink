import React from "react";
import Link from "next/link";
import { ShieldAlert, ArrowRight } from "lucide-react";

interface AdminUnauthorizedViewProps {
  defaultPath: string;
}

export default function AdminUnauthorizedView({
  defaultPath,
}: AdminUnauthorizedViewProps) {
  return (
    <div className="min-h-[65vh] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-rose-200 shadow-lg p-8 text-center space-y-5">
        <div className="w-16 h-16 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 mx-auto flex items-center justify-center">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-extrabold text-[#161514]">
            ⛔ غير مصرح لك بالوصول لهذه الصفحة
          </h1>
          <p className="text-xs text-[#161514]/65 leading-relaxed">
            حسابك لا يملك الصلاحية المطلوبة لفتح هذا القسم. يمكنك العودة إلى الأقسام المخصصة لمهامك أو التواصل مع المشرف الرئيسي.
          </p>
        </div>
        <Link
          href={defaultPath}
          className="min-h-[44px] px-6 py-3 rounded-2xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold inline-flex items-center justify-center gap-2 shadow-sm transition"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة إلى صفحتي المصرح بها</span>
        </Link>
      </div>
    </div>
  );
}
