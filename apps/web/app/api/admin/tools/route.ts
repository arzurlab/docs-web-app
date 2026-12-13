import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { AdminUpdateToolSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAdminUser } from "@/lib/authorization/rbac";
import { recordAuditLog } from "@/lib/security/audit";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    await requireAdminUser(request);
    const tools = await prisma.tool.findMany({
      orderBy: { sortOrder: "asc" },
      include: {
        category: true,
        _count: { select: { jobs: true } },
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        tools: tools.map((t) => ({
          id: t.id,
          slug: t.slug,
          name: t.name,
          categoryName: t.category.name,
          categorySlug: t.category.slug,
          inputFormats: t.inputFormats,
          outputFormats: t.outputFormats,
          processingEngine: t.processingEngine,
          workerQueue: t.workerQueue,
          accessLevel: t.accessLevel,
          guestEnabled: t.guestEnabled,
          isEnabled: t.isEnabled,
          maxFileSizeBytes: Number(t.maxFileSizeBytes),
          maxFilesCount: t.maxFilesCount,
          jobsCount: t._count.jobs,
        })),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest): Promise<Response> {
  try {
    const adminCtx = await requireAdminUser(request);
    const raw = await request.json();
    const parsed = AdminUpdateToolSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid tool configuration payload.", "INVALID_PAYLOAD", 400);
    }

    const before = await prisma.tool.findUnique({ where: { slug: parsed.data.slug } });
    if (!before) {
      throw new ValidationError("Tool not found.", "NOT_FOUND", 404);
    }

    const updated = await prisma.tool.update({
      where: { slug: parsed.data.slug },
      data: {
        ...(parsed.data.isEnabled !== undefined ? { isEnabled: parsed.data.isEnabled } : {}),
        ...(parsed.data.guestEnabled !== undefined
          ? { guestEnabled: parsed.data.guestEnabled }
          : {}),
        ...(parsed.data.accessLevel ? { accessLevel: parsed.data.accessLevel } : {}),
        ...(parsed.data.maxFileSizeBytes
          ? { maxFileSizeBytes: BigInt(parsed.data.maxFileSizeBytes) }
          : {}),
        ...(parsed.data.maxFilesCount ? { maxFilesCount: parsed.data.maxFilesCount } : {}),
      },
    });

    await recordAuditLog({
      actorUserId: adminCtx.profile.id,
      actorSubject: adminCtx.profile.angkorGateSubject,
      actorRole: adminCtx.profile.applicationRole,
      action: "admin.tool.updated",
      targetType: "Tool",
      targetId: updated.slug,
      beforeJson: {
        isEnabled: before.isEnabled,
        guestEnabled: before.guestEnabled,
        accessLevel: before.accessLevel,
      },
      afterJson: {
        isEnabled: updated.isEnabled,
        guestEnabled: updated.guestEnabled,
        accessLevel: updated.accessLevel,
      },
      request,
    });

    return NextResponse.json({
      ok: true,
      data: {
        slug: updated.slug,
        isEnabled: updated.isEnabled,
        guestEnabled: updated.guestEnabled,
        accessLevel: updated.accessLevel,
        maxFileSizeBytes: Number(updated.maxFileSizeBytes),
        maxFilesCount: updated.maxFilesCount,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
