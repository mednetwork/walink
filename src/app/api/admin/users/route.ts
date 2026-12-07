import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  ADMIN_USERS_SETTING_KEY,
  hashAdminPassword,
  invalidateAdminUsersCache,
  listStoredAdminUsers,
  normalizeAdminUsername,
  requireAdminAccess,
  sanitizeStaffPermissions,
  toPublicAdminUser,
  type StoredAdminUser,
} from "@/lib/admin-users";
import { ensureRuntimeEnvLoaded } from "@/lib/runtime-env";

export const dynamic = "force-dynamic";

function parseList(raw?: string | null): StoredAdminUser[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredAdminUser[]) : [];
  } catch {
    return [];
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAdminAccess(req, "SUPER_ADMIN");
  if (auth.response) return auth.response;

  try {
    const users = await listStoredAdminUsers({ bypassCache: true });
    return NextResponse.json({
      users: users.map(toPublicAdminUser),
    });
  } catch (error: unknown) {
    console.error("[AdminUsers] GET error:", error);
    return NextResponse.json(
      { error: "تعذر جلب قائمة المستخدمين" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminAccess(req, "SUPER_ADMIN");
  if (auth.response) return auth.response;

  try {
    ensureRuntimeEnvLoaded();
    const body = (await req.json().catch(() => ({}))) as {
      name?: unknown;
      username?: unknown;
      password?: unknown;
      roleLabel?: unknown;
      permissions?: unknown;
    };

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const username =
      typeof body.username === "string"
        ? normalizeAdminUsername(body.username)
        : "";
    const password = typeof body.password === "string" ? body.password : "";
    const roleLabel =
      typeof body.roleLabel === "string" && body.roleLabel.trim()
        ? body.roleLabel.trim().slice(0, 60)
        : "عضو فريق";
    const permissions = sanitizeStaffPermissions(body.permissions);

    if (!name || name.length < 2) {
      return NextResponse.json(
        { error: "يرجى إدخال الاسم الكامل للمستخدم (حرفين على الأقل)." },
        { status: 400 }
      );
    }

    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      return NextResponse.json(
        {
          error:
            "اسم المستخدم يجب أن يكون بين 3 و 32 حرفاً (أحرف إنجليزية، أرقام، نقطة، شرطة).",
        },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "كلمة المرور يجب أن تتكون من 8 أحرف على الأقل." },
        { status: 400 }
      );
    }

    if (permissions.length === 0) {
      return NextResponse.json(
        { error: "يرجى اختيار مهمة/صلاحية واحدة على الأقل لهذا المستخدم." },
        { status: 400 }
      );
    }

    const rootUsername = normalizeAdminUsername(process.env.ADMIN_USERNAME || "");
    if (rootUsername && username === rootUsername) {
      return NextResponse.json(
        { error: "لا يمكن استخدام نفس اسم المستخدم الخاص بالمشرف الرئيسي." },
        { status: 409 }
      );
    }

    const { passwordHash, salt } = await hashAdminPassword(password);
    const nowIso = new Date().toISOString();
    const newUser: StoredAdminUser = {
      id: `usr_${crypto.randomBytes(8).toString("hex")}`,
      name: name.slice(0, 80),
      username,
      roleLabel,
      passwordHash,
      salt,
      permissions,
      isActive: true,
      tokenVersion: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastLoginAt: null,
    };

    const result = await prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: ADMIN_USERS_SETTING_KEY },
        create: { key: ADMIN_USERS_SETTING_KEY, value: "[]" },
        update: {},
      });

      await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${ADMIN_USERS_SETTING_KEY} FOR UPDATE`;

      const row = await tx.systemSetting.findUnique({
        where: { key: ADMIN_USERS_SETTING_KEY },
        select: { value: true },
      });

      const list = parseList(row?.value);
      if (list.some((u) => u.username === username)) {
        return { conflict: true as const, users: list };
      }

      const nextList = [newUser, ...list];
      await tx.systemSetting.update({
        where: { key: ADMIN_USERS_SETTING_KEY },
        data: { value: JSON.stringify(nextList) },
      });

      return { conflict: false as const, users: nextList };
    });

    if (result.conflict) {
      return NextResponse.json(
        { error: "اسم المستخدم مستعمل مسبقاً، يرجى اختيار اسم آخر." },
        { status: 409 }
      );
    }

    invalidateAdminUsersCache();

    return NextResponse.json(
      {
        success: true,
        message: "تم إنشاء المستخدم وتعيين مهامه بنجاح",
        user: toPublicAdminUser(newUser),
        users: result.users.map(toPublicAdminUser),
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error("[AdminUsers] POST error:", error);
    return NextResponse.json(
      { error: "تعذر إنشاء المستخدم" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminAccess(req, "SUPER_ADMIN");
  if (auth.response) return auth.response;

  try {
    const body = (await req.json().catch(() => ({}))) as {
      id?: unknown;
      name?: unknown;
      roleLabel?: unknown;
      permissions?: unknown;
      isActive?: unknown;
      newPassword?: unknown;
    };

    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!id) {
      return NextResponse.json({ error: "معرف المستخدم مطلوب" }, { status: 400 });
    }

    const newPassword =
      typeof body.newPassword === "string" ? body.newPassword : "";
    if (newPassword && newPassword.length < 8) {
      return NextResponse.json(
        { error: "كلمة المرور الجديدة يجب أن تتكون من 8 أحرف على الأقل." },
        { status: 400 }
      );
    }

    const nextPermissions =
      body.permissions !== undefined
        ? sanitizeStaffPermissions(body.permissions)
        : undefined;
    if (nextPermissions !== undefined && nextPermissions.length === 0) {
      return NextResponse.json(
        { error: "يجب الإبقاء على صلاحية واحدة على الأقل للمستخدم." },
        { status: 400 }
      );
    }

    const txResult = await prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: ADMIN_USERS_SETTING_KEY },
        create: { key: ADMIN_USERS_SETTING_KEY, value: "[]" },
        update: {},
      });

      await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${ADMIN_USERS_SETTING_KEY} FOR UPDATE`;

      const row = await tx.systemSetting.findUnique({
        where: { key: ADMIN_USERS_SETTING_KEY },
        select: { value: true },
      });

      const list = parseList(row?.value);
      const idx = list.findIndex((u) => u.id === id);
      if (idx === -1) {
        return { found: false as const, users: list };
      }

      const target = list[idx];
      const activeChanged =
        typeof body.isActive === "boolean" && body.isActive !== target.isActive;
      const passwordChanged = Boolean(newPassword);

      let nextPasswordHash = target.passwordHash;
      let nextSalt = target.salt;
      if (passwordChanged) {
        const hashed = await hashAdminPassword(newPassword);
        nextPasswordHash = hashed.passwordHash;
        nextSalt = hashed.salt;
      }

      const updatedUser: StoredAdminUser = {
        ...target,
        name:
          typeof body.name === "string" && body.name.trim().length >= 2
            ? body.name.trim().slice(0, 80)
            : target.name,
        roleLabel:
          typeof body.roleLabel === "string" && body.roleLabel.trim()
            ? body.roleLabel.trim().slice(0, 60)
            : target.roleLabel,
        permissions: nextPermissions ?? target.permissions,
        isActive:
          typeof body.isActive === "boolean" ? body.isActive : target.isActive,
        passwordHash: nextPasswordHash,
        salt: nextSalt,
        // Increment tokenVersion whenever password or active status changes for instant revocation
        tokenVersion:
          passwordChanged || activeChanged
            ? target.tokenVersion + 1
            : target.tokenVersion,
        updatedAt: new Date().toISOString(),
      };

      const nextList = [...list];
      nextList[idx] = updatedUser;

      await tx.systemSetting.update({
        where: { key: ADMIN_USERS_SETTING_KEY },
        data: { value: JSON.stringify(nextList) },
      });

      return { found: true as const, users: nextList, user: updatedUser };
    });

    if (!txResult.found) {
      return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });
    }

    invalidateAdminUsersCache();

    return NextResponse.json({
      success: true,
      message: "تم تحديث بيانات وصلاحيات المستخدم بنجاح",
      user: toPublicAdminUser(txResult.user),
      users: txResult.users.map(toPublicAdminUser),
    });
  } catch (error: unknown) {
    console.error("[AdminUsers] PATCH error:", error);
    return NextResponse.json(
      { error: "تعذر تحديث المستخدم" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminAccess(req, "SUPER_ADMIN");
  if (auth.response) return auth.response;

  try {
    const id = req.nextUrl.searchParams.get("id")?.trim() || "";
    if (!id) {
      return NextResponse.json({ error: "معرف المستخدم مطلوب" }, { status: 400 });
    }

    const txResult = await prisma.$transaction(async (tx) => {
      await tx.systemSetting.upsert({
        where: { key: ADMIN_USERS_SETTING_KEY },
        create: { key: ADMIN_USERS_SETTING_KEY, value: "[]" },
        update: {},
      });

      await tx.$queryRaw`SELECT \`key\` FROM \`SystemSetting\` WHERE \`key\` = ${ADMIN_USERS_SETTING_KEY} FOR UPDATE`;

      const row = await tx.systemSetting.findUnique({
        where: { key: ADMIN_USERS_SETTING_KEY },
        select: { value: true },
      });

      const list = parseList(row?.value);
      const nextList = list.filter((u) => u.id !== id);
      if (nextList.length === list.length) {
        return { found: false as const, users: list };
      }

      await tx.systemSetting.update({
        where: { key: ADMIN_USERS_SETTING_KEY },
        data: { value: JSON.stringify(nextList) },
      });

      return { found: true as const, users: nextList };
    });

    if (!txResult.found) {
      return NextResponse.json({ error: "المستخدم غير موجود" }, { status: 404 });
    }

    invalidateAdminUsersCache();

    return NextResponse.json({
      success: true,
      message: "تم حذف المستخدم نهائياً",
      users: txResult.users.map(toPublicAdminUser),
    });
  } catch (error: unknown) {
    console.error("[AdminUsers] DELETE error:", error);
    return NextResponse.json(
      { error: "تعذر حذف المستخدم" },
      { status: 500 }
    );
  }
}
