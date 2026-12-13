import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { AdminGuestSettingsSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAdminUser } from "@/lib/authorization/rbac";
import { getActiveGuestPolicy } from "@/lib/guest/session";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireAdminUser(request);
    const policy = await getActiveGuestPolicy();
    return NextResponse.json({ ok: true, data: policy });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PUT(request: NextRequest): Promise<Response> {
  try {
    const adminCtx = await requireAdminUser(request);
    const raw = await request.json();
    const parsed = AdminGuestSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
        "INVALID_GUEST_SETTINGS",
        400,
      );
    }

    const before = await getActiveGuestPolicy();
    await prisma.systemSetting.upsert({
      where: { key: "guest.policy" },
      update: {
        valueJson: parsed.data,
        updatedByUserId: adminCtx.profile.id,
      },
      create: {
        key: "guest.policy",
        category: "guest",
        description: "Configurable guest mode access, retention, and quota limits.",
        valueJson: parsed.data,
        updatedByUserId: adminCtx.profile.id,
      },
    });

    await recordAuditLog({
      actorUserId: adminCtx.profile.id,
      actorSubject: adminCtx.profile.angkorGateSubject,
      actorRole: adminCtx.profile.applicationRole,
      action: "admin.guest_policy.updated",
      targetType: "SystemSetting",
      targetId: "guest.policy",
      beforeJson: before,
      afterJson: parsed.data,
      request,
    });

    return NextResponse.json({ ok: true, data: parsed.data });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
