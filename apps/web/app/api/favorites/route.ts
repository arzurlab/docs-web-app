import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const items = await prisma.favorite.findMany({
      where: { userProfileId: authCtx.profile.id },
      orderBy: { createdAt: "desc" },
      include: { file: true },
    });

    return NextResponse.json({
      ok: true,
      data: {
        favoriteToolSlugs: items.filter((i) => i.toolSlug).map((i) => i.toolSlug!),
        favoriteFiles: items
          .filter((i) => i.file && !i.file.isDeleted)
          .map((i) => ({
            favoriteId: i.id,
            id: i.file!.id,
            name: i.file!.originalName,
            extension: i.file!.extension,
            sizeBytes: Number(i.file!.sizeBytes),
            createdAt: i.file!.createdAt.toISOString(),
            downloadUrl: `/api/files/${i.file!.id}/download`,
          })),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const body = (await request.json()) as { fileId?: string; toolSlug?: string };
    if (!body.fileId && !body.toolSlug) {
      throw new ValidationError("Either fileId or toolSlug is required.", "MISSING_TARGET", 400);
    }

    if (body.toolSlug) {
      const existing = await prisma.favorite.findUnique({
        where: {
          userProfileId_toolSlug: {
            userProfileId: authCtx.profile.id,
            toolSlug: body.toolSlug,
          },
        },
      });
      if (existing) {
        await prisma.favorite.delete({ where: { id: existing.id } });
        return NextResponse.json({ ok: true, data: { active: false, toolSlug: body.toolSlug } });
      }
      await prisma.favorite.create({
        data: { userProfileId: authCtx.profile.id, toolSlug: body.toolSlug },
      });
      return NextResponse.json({ ok: true, data: { active: true, toolSlug: body.toolSlug } });
    }

    if (body.fileId) {
      const file = await prisma.file.findUnique({ where: { id: body.fileId } });
      if (!file || file.isDeleted || file.ownerUserId !== authCtx.profile.id) {
        throw new ValidationError("File not found.", "NOT_FOUND", 404);
      }
      const existing = await prisma.favorite.findUnique({
        where: {
          userProfileId_fileId: {
            userProfileId: authCtx.profile.id,
            fileId: body.fileId,
          },
        },
      });
      if (existing) {
        await prisma.favorite.delete({ where: { id: existing.id } });
        return NextResponse.json({ ok: true, data: { active: false, fileId: body.fileId } });
      }
      await prisma.favorite.create({
        data: { userProfileId: authCtx.profile.id, fileId: body.fileId },
      });
      return NextResponse.json({ ok: true, data: { active: true, fileId: body.fileId } });
    }

    return NextResponse.json({ ok: true, data: {} });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
