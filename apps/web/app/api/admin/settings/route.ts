import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAdminUser } from "@/lib/authorization/rbac";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireAdminUser(request);
    const settings = await prisma.systemSetting.findMany({
      orderBy: { key: "asc" },
    });
    return NextResponse.json({ ok: true, data: { settings } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest): Promise<Response> {
  try {
    const adminCtx = await requireAdminUser(request);
    const body = (await request.json()) as {
      key?: string;
      category?: string;
      valueJson?: unknown;
      description?: string;
    };

    if (!body.key || body.valueJson === undefined) {
      throw new ValidationError("Setting key and valueJson are required.", "INVALID_PAYLOAD", 400);
    }

    const before = await prisma.systemSetting.findUnique({ where: { key: body.key } });
    const updated = await prisma.systemSetting.upsert({
      where: { key: body.key },
      update: {
        valueJson: body.valueJson as object,
        ...(body.description ? { description: body.description } : {}),
        updatedByUserId: adminCtx.profile.id,
      },
      create: {
        key: body.key,
        category: body.category ?? "general",
        valueJson: body.valueJson as object,
        description: body.description ?? null,
        updatedByUserId: adminCtx.profile.id,
      },
    });

    await recordAuditLog({
      actorUserId: adminCtx.profile.id,
      actorSubject: adminCtx.profile.angkorGateSubject,
      actorRole: adminCtx.profile.applicationRole,
      action: "admin.setting.updated",
      targetType: "SystemSetting",
      targetId: updated.key,
      beforeJson: before?.valueJson,
      afterJson: updated.valueJson,
      request,
    });

    return NextResponse.json({ ok: true, data: updated });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
