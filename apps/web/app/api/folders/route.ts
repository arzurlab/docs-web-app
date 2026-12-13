import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { CreateFolderSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const folders = await prisma.folder.findMany({
      where: { ownerUserId: authCtx.profile.id },
      orderBy: { name: "asc" },
      include: {
        _count: { select: { files: { where: { isDeleted: false } } } },
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        folders: folders.map((f) => ({
          id: f.id,
          name: f.name,
          color: f.color,
          parentId: f.parentId,
          filesCount: f._count.files,
          createdAt: f.createdAt.toISOString(),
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
    const raw = await request.json();
    const parsed = CreateFolderSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid folder name.", "INVALID_FOLDER", 400);
    }

    const parentId = parsed.data.parentId ?? null;
    if (parentId) {
      const parentFolder = await prisma.folder.findFirst({
        where: { id: parentId, ownerUserId: authCtx.profile.id },
        select: { id: true },
      });
      if (!parentFolder) {
        throw new ValidationError("Parent folder not found.", "FOLDER_NOT_FOUND", 404);
      }
    }

    const folder = await prisma.folder.create({
      data: {
        name: parsed.data.name,
        parentId,
        color: parsed.data.color ?? "#2563eb",
        ownerUserId: authCtx.profile.id,
      },
    });

    return NextResponse.json(
      {
        ok: true,
        data: {
          id: folder.id,
          name: folder.name,
          parentId: folder.parentId,
          color: folder.color,
        },
      },
      { status: 201 },
    );
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const folderId = request.nextUrl.searchParams.get("id");
    if (!folderId) {
      throw new ValidationError("Folder id query parameter is required.", "MISSING_ID", 400);
    }

    const folder = await prisma.folder.findUnique({ where: { id: folderId } });
    if (!folder || folder.ownerUserId !== authCtx.profile.id) {
      throw new ValidationError("Folder not found.", "NOT_FOUND", 404);
    }

    await prisma.folder.delete({ where: { id: folder.id } });
    return NextResponse.json({ ok: true, data: { deletedId: folder.id } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
