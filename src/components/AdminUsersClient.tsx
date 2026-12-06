"use client";

import React, { useMemo, useState } from "react";
import {
  Users,
  UserPlus,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Edit3,
  Trash2,
  KeyRound,
  Power,
  X,
  Loader2,
  Check,
  Lock,
  Sparkles,
} from "lucide-react";
import type { AdminPermission } from "@/lib/auth";
import type { PublicAdminUserDto } from "@/lib/admin-users";

interface AdminUsersClientProps {
  initialUsers: PublicAdminUserDto[];
}

interface PermissionDef {
  id: AdminPermission;
  label: string;
  desc: string;
}

const PERMISSION_DEFINITIONS: readonly PermissionDef[] = [
  {
    id: "merchants:view",
    label: "عرض المتاجر والإحصائيات",
    desc: "الوصول إلى لوحة المتاجر الرئيسية والاطلاع على البيانات",
  },
  {
    id: "merchants:manage",
    label: "إضافة وتعديل المتاجر",
    desc: "إنشاء متاجر جديدة، تعديل الإعدادات، وشحن الأرصدة",
  },
  {
    id: "merchants:delete",
    label: "حذف المتاجر نهائياً",
    desc: "صلاحية حساسة لحذف متجر وبطاقاته من النظام",
  },
  {
    id: "billing:manage",
    label: "إدارة الفوترة وقفل المتاجر",
    desc: "تأكيد الدفع، تحميل/إرسال فواتير PDF، الوضع المجاني، وقفل/فتح المتجر",
  },
  {
    id: "stands:manage",
    label: "ستاندات QR الميدانية",
    desc: "توليد، طباعة، وربط الحوامل الذكية بالمتاجر",
  },
  {
    id: "outreach:manage",
    label: "المبيعات والاستقطاب (Outreach)",
    desc: "إدارة الطلبات الواردة وتوليد رسائل المبيعات",
  },
  {
    id: "automations:manage",
    label: "محرك الأتمتة (Automations)",
    desc: "مراقبة وتشغيل حملات الاسترجاع التلقائي",
  },
] as const;

const ROLE_PRESETS: Array<{
  id: string;
  label: string;
  roleTitle: string;
  permissions: AdminPermission[];
}> = [
  {
    id: "sales",
    label: "فريق المبيعات",
    roleTitle: "مدير مبيعات",
    permissions: [
      "merchants:view",
      "merchants:manage",
      "outreach:manage",
      "stands:manage",
    ],
  },
  {
    id: "billing",
    label: "المحاسب",
    roleTitle: "مسؤول الفوترة",
    permissions: ["merchants:view", "billing:manage"],
  },
  {
    id: "support",
    label: "الدعم الفني",
    roleTitle: "دعم فني",
    permissions: ["merchants:view", "merchants:manage", "stands:manage"],
  },
  {
    id: "manager",
    label: "مدير عمليات",
    roleTitle: "مدير عمليات",
    permissions: [
      "merchants:view",
      "merchants:manage",
      "billing:manage",
      "stands:manage",
      "outreach:manage",
      "automations:manage",
    ],
  },
];

const PERM_LABEL_MAP = new Map<AdminPermission, string>(
  PERMISSION_DEFINITIONS.map((p) => [p.id, p.label])
);

function formatDateAr(iso?: string | null): string {
  if (!iso) return "لم يسجل الدخول بعد";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("fr-MA", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export default function AdminUsersClient({
  initialUsers,
}: AdminUsersClientProps) {
  const [users, setUsers] = useState<PublicAdminUserDto[]>(initialUsers);
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingUser, setEditingUser] = useState<PublicAdminUserDto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicAdminUserDto | null>(null);

  // Form fields
  const [name, setName] = useState<string>("");
  const [username, setUsername] = useState<string>("");
  const [roleLabel, setRoleLabel] = useState<string>("عضو فريق");
  const [password, setPassword] = useState<string>("");
  const [permissions, setPermissions] = useState<AdminPermission[]>([
    "merchants:view",
  ]);

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const stats = useMemo(() => {
    const active = users.filter((u) => u.isActive).length;
    return {
      total: users.length,
      active,
      disabled: users.length - active,
    };
  }, [users]);

  const openCreateModal = () => {
    setEditingUser(null);
    setName("");
    setUsername("");
    setRoleLabel("عضو فريق");
    setPassword("");
    setPermissions(["merchants:view"]);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (user: PublicAdminUserDto) => {
    setEditingUser(user);
    setName(user.name);
    setUsername(user.username);
    setRoleLabel(user.roleLabel);
    setPassword("");
    setPermissions([...user.permissions]);
    setFormError(null);
    setIsModalOpen(true);
  };

  const togglePermission = (perm: AdminPermission) => {
    setPermissions((prev) =>
      prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
    );
  };

  const applyPreset = (preset: (typeof ROLE_PRESETS)[number]) => {
    setRoleLabel(preset.roleTitle);
    setPermissions([...preset.permissions]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFeedback(null);

    if (name.trim().length < 2) {
      setFormError("يرجى إدخال الاسم الكامل للمستخدم.");
      return;
    }
    if (!editingUser && !/^[a-z0-9._-]{3,32}$/.test(username.trim().toLowerCase())) {
      setFormError("اسم المستخدم يجب أن يكون بين 3 و 32 حرفاً إنجليزياً أو أرقام.");
      return;
    }
    if (!editingUser && password.length < 8) {
      setFormError("كلمة المرور يجب أن تتكون من 8 أحرف على الأقل.");
      return;
    }
    if (editingUser && password.length > 0 && password.length < 8) {
      setFormError("كلمة المرور الجديدة يجب أن تتكون من 8 أحرف على الأقل.");
      return;
    }
    if (permissions.length === 0) {
      setFormError("يرجى اختيار مهمة واحدة على الأقل.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: editingUser ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          editingUser
            ? {
                id: editingUser.id,
                name: name.trim(),
                roleLabel: roleLabel.trim() || "عضو فريق",
                permissions,
                newPassword: password || undefined,
              }
            : {
                name: name.trim(),
                username: username.trim().toLowerCase(),
                roleLabel: roleLabel.trim() || "عضو فريق",
                password,
                permissions,
              }
        ),
        signal: AbortSignal.timeout(10000),
      });

      const data = (await res.json()) as {
        success?: boolean;
        message?: string;
        error?: string;
        users?: PublicAdminUserDto[];
      };

      if (!res.ok || !data.success) {
        throw new Error(data.error || "تعذر حفظ بيانات المستخدم");
      }

      if (Array.isArray(data.users)) {
        setUsers(data.users);
      }
      setIsModalOpen(false);
      setFeedback({
        type: "success",
        text: data.message || "تم الحفظ بنجاح",
      });
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : "حدث خطأ غير متوقع"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (user: PublicAdminUserDto) => {
    setBusyId(user.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: user.id,
          isActive: !user.isActive,
        }),
        signal: AbortSignal.timeout(10000),
      });
      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        users?: PublicAdminUserDto[];
      };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "تعذر تحديث حالة المستخدم");
      }
      if (Array.isArray(data.users)) {
        setUsers(data.users);
      }
      setFeedback({
        type: "success",
        text: user.isActive
          ? `تم تعطيل حساب "${user.name}" وإلغاء جلسته فوراً`
          : `تم إعادة تفعيل حساب "${user.name}"`,
      });
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر تحديث حالة المستخدم",
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/admin/users?id=${encodeURIComponent(deleteTarget.id)}`,
        {
          method: "DELETE",
          signal: AbortSignal.timeout(10000),
        }
      );
      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        users?: PublicAdminUserDto[];
      };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "تعذر حذف المستخدم");
      }
      if (Array.isArray(data.users)) {
        setUsers(data.users);
      }
      setFeedback({
        type: "success",
        text: `تم حذف المستخدم "${deleteTarget.name}" نهائياً`,
      });
      setDeleteTarget(null);
    } catch (err: unknown) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر حذف المستخدم",
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-[#161514] tracking-tight flex items-center gap-2.5">
            <Users className="w-6 h-6 text-[#F85B04]" />
            <span>المستخدمين وتوزيع المهام</span>
          </h1>
          <p className="text-xs text-[#161514]/65 mt-1">
            أضف أعضاء فريقك وخصّص بدقة الصفحات والمهام المسموح لكل مستخدم بالوصول إليها.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] hover:from-[#F85B04] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md shadow-[#F85B04]/25 transition cursor-pointer self-start sm:self-auto"
        >
          <UserPlus className="w-4 h-4" />
          <span>إضافة مستخدم جديد</span>
        </button>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-center gap-2.5 ${
            feedback.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-emerald-50 border-emerald-200 text-emerald-800"
          }`}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <span className="text-xs text-[#161514]/65 block">إجمالي الفريق</span>
          <p className="text-xl font-extrabold font-mono text-[#161514] mt-1">
            {stats.total}
          </p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <span className="text-xs text-[#161514]/65 block">حسابات نشطة</span>
          <p className="text-xl font-extrabold font-mono text-emerald-700 mt-1">
            {stats.active}
          </p>
        </div>
        <div className="bg-white p-4 rounded-2xl border border-[#161514]/10 shadow-sm">
          <span className="text-xs text-[#161514]/65 block">حسابات معطّلة</span>
          <p className="text-xl font-extrabold font-mono text-rose-700 mt-1">
            {stats.disabled}
          </p>
        </div>
      </div>

      {/* Users List */}
      {users.length === 0 ? (
        <div className="bg-white rounded-3xl border border-[#161514]/10 shadow-sm p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-[#F85B04]/10 border border-[#F85B04]/25 text-[#DA5004] mx-auto flex items-center justify-center">
            <ShieldCheck className="w-7 h-7" />
          </div>
          <h2 className="text-base font-extrabold text-[#161514]">
            لا يوجد مستخدمون مضافون حالياً
          </h2>
          <p className="text-xs text-[#161514]/65 max-w-md mx-auto leading-relaxed">
            يمكنك إضافة مستخدمين لفريق المبيعات أو المحاسبة أو الدعم الفني ومنح كل واحد منهم صلاحيات محددة فقط دون كشف باقي أقسام المنصة.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-[#FA7F3B]" />
            <span>إضافة أول مستخدم</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {users.map((user) => {
            const isBusy = busyId === user.id;
            return (
              <article
                key={user.id}
                className={`bg-white rounded-3xl border shadow-sm p-5 space-y-4 transition ${
                  user.isActive
                    ? "border-[#161514]/10"
                    : "border-rose-200 bg-rose-50/20 opacity-90"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-base font-extrabold text-[#161514] truncate">
                        {user.name}
                      </h2>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          user.isActive
                            ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                            : "bg-rose-100 text-rose-800 border border-rose-200"
                        }`}
                      >
                        {user.isActive ? "نشط" : "معطّل"}
                      </span>
                    </div>
                    <p className="text-xs text-[#161514]/65 flex items-center gap-2 flex-wrap">
                      <span dir="ltr" className="font-mono font-bold text-[#DA5004]">
                        @{user.username}
                      </span>
                      <span>•</span>
                      <span>{user.roleLabel}</span>
                      <span>•</span>
                      <span>آخر دخول: {formatDateAr(user.lastLoginAt)}</span>
                    </p>
                  </div>
                </div>

                {/* Assigned Tasks / Permissions */}
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-[#161514]/65">
                    المهام المصرح بها ({user.permissions.length}):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {user.permissions.map((perm) => (
                      <span
                        key={perm}
                        className="px-2.5 py-1 rounded-xl bg-[#EFEAE4] border border-[#161514]/10 text-[11px] font-semibold text-[#161514]"
                      >
                        {PERM_LABEL_MAP.get(perm) || perm}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#161514]/10">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => openEditModal(user)}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#161514] hover:bg-[#2A2826] text-white text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-[#FA7F3B]" />
                    <span>تعديل المهام / كلمة المرور</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleToggleActive(user)}
                    className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 ${
                      user.isActive
                        ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200"
                        : "bg-emerald-600 hover:bg-emerald-700 text-white"
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Power className="w-3.5 h-3.5" />
                    )}
                    <span>{user.isActive ? "تعطيل" : "تفعيل"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setDeleteTarget(user)}
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1 transition cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit User Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-user-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="إغلاق"
            disabled={submitting}
            onClick={() => setIsModalOpen(false)}
            className="fixed inset-0 bg-black/65 backdrop-blur-sm cursor-default"
          />

          <form
            onSubmit={handleSubmit}
            className="relative z-10 w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white rounded-3xl border border-[#161514]/15 shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="admin-user-modal-title"
                  className="text-lg font-extrabold text-[#161514]"
                >
                  {editingUser
                    ? `تعديل صلاحيات: ${editingUser.name}`
                    : "إضافة مستخدم جديد للفريق"}
                </h2>
                <p className="text-xs text-[#161514]/65 mt-0.5">
                  اختر المهام المسموحة بدقة؛ لن يتمكن المستخدم من فتح أي قسم غير محدد.
                </p>
              </div>
              <button
                type="button"
                aria-label="إغلاق"
                disabled={submitting}
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] -mt-1 -me-1 rounded-xl flex items-center justify-center text-[#161514]/65 hover:text-[#161514] hover:bg-[#EFEAE4] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Quick Role Presets */}
            <div className="space-y-2">
              <span className="text-xs font-bold text-[#161514] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#F85B04]" />
                <span>قوالب مهام جاهزة (اختياري):</span>
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {ROLE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="min-h-[40px] px-2.5 py-2 rounded-xl bg-[#EFEAE4] hover:bg-[#F85B04]/15 border border-[#161514]/10 text-xs font-bold text-[#161514] transition cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Basic Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-user-name"
                  className="block text-xs font-bold text-[#161514]"
                >
                  الاسم الكامل *
                </label>
                <input
                  id="admin-user-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="مثال: أمين بنعلي"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 focus:bg-white focus:border-[#F85B04] focus:outline-none text-base text-[#161514]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-user-role-label"
                  className="block text-xs font-bold text-[#161514]"
                >
                  المسمى الوظيفي
                </label>
                <input
                  id="admin-user-role-label"
                  type="text"
                  value={roleLabel}
                  onChange={(e) => setRoleLabel(e.target.value)}
                  placeholder="مثال: مسؤول الفوترة"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 focus:bg-white focus:border-[#F85B04] focus:outline-none text-base text-[#161514]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-user-username"
                  className="block text-xs font-bold text-[#161514]"
                >
                  اسم المستخدم للدخول (Username) *
                </label>
                <input
                  id="admin-user-username"
                  type="text"
                  dir="ltr"
                  required
                  disabled={Boolean(editingUser)}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="amine.sales"
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 focus:bg-white focus:border-[#F85B04] focus:outline-none text-base font-mono text-[#161514] disabled:opacity-60"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-user-password"
                  className="block text-xs font-bold text-[#161514]"
                >
                  {editingUser
                    ? "كلمة مرور جديدة (اتركها فارغة للإبقاء)"
                    : "كلمة المرور (8 أحرف على الأقل) *"}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[#161514]/50 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                  <input
                    id="admin-user-password"
                    type="password"
                    dir="ltr"
                    required={!editingUser}
                    minLength={editingUser ? undefined : 8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[44px] ps-10 pe-3.5 py-2 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 focus:bg-white focus:border-[#F85B04] focus:outline-none text-base font-mono text-[#161514]"
                  />
                </div>
              </div>
            </div>

            {/* Granular Permissions Checkboxes */}
            <div className="space-y-2.5">
              <span className="block text-xs font-bold text-[#161514]">
                المهام والصلاحيات الممنوحة ({permissions.length}):
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PERMISSION_DEFINITIONS.map((perm) => {
                  const checked = permissions.includes(perm.id);
                  return (
                    <button
                      key={perm.id}
                      type="button"
                      onClick={() => togglePermission(perm.id)}
                      className={`min-h-[56px] p-3 rounded-2xl border text-start transition flex items-start gap-2.5 cursor-pointer ${
                        checked
                          ? "bg-[#F85B04]/10 border-[#F85B04] ring-1 ring-[#F85B04]"
                          : "bg-[#EFEAE4]/50 border-[#161514]/15 hover:bg-[#EFEAE4]"
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 mt-0.5 border ${
                          checked
                            ? "bg-[#F85B04] border-[#F85B04] text-white"
                            : "bg-white border-[#161514]/25"
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-bold text-[#161514]">
                          {perm.label}
                        </span>
                        <span className="block text-[11px] text-[#161514]/65 leading-snug mt-0.5">
                          {perm.desc}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-3 rounded-2xl bg-[#EFEAE4]/80 border border-[#161514]/10 text-[11px] text-[#161514]/65 flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#DA5004] shrink-0" />
              <span>
                إدارة المستخدمين وتغيير الصلاحيات تبقى محصورة بحساب المشرف الرئيسي (Super Admin) فقط.
              </span>
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] px-5 py-2.5 rounded-2xl bg-gradient-to-r from-[#F9742A] to-[#F85B04] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md transition cursor-pointer disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>
                  {editingUser ? "حفظ التعديلات" : "إنشاء المستخدم الآن"}
                </span>
              </button>

              <button
                type="button"
                disabled={submitting}
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#EFEAE4] hover:bg-[#E5DFD7] border border-[#161514]/15 text-[#161514] text-xs font-semibold cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-admin-user-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <button
            type="button"
            aria-label="إغلاق"
            onClick={() => setDeleteTarget(null)}
            className="fixed inset-0 bg-black/65 backdrop-blur-sm cursor-default"
          />
          <div className="relative z-10 w-full max-w-sm bg-white rounded-3xl border border-rose-200 shadow-2xl p-6 space-y-4">
            <h3
              id="delete-admin-user-title"
              className="text-base font-extrabold text-[#161514]"
            >
              تأكيد حذف المستخدم
            </h3>
            <p className="text-xs text-[#161514]/65 leading-relaxed">
              هل أنت متأكد من حذف حساب{" "}
              <strong className="text-[#161514]">{deleteTarget.name}</strong> (
              <span dir="ltr" className="font-mono">
                @{deleteTarget.username}
              </span>
              )؟ سيتم إلغاء وصوله فوراً.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busyId === deleteTarget.id ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>حذف نهائياً</span>
              </button>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] px-5 py-2.5 rounded-2xl bg-[#EFEAE4] border border-[#161514]/15 text-[#161514] text-xs font-semibold cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
