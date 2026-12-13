import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { CreateSignatureSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const signatures = await prisma.signature.findMany({
      where: { userProfileId: authCtx.profile.id },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      ok: true,
      data: { signatures },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const raw = await request.json();
    const parsed = CreateSignatureSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid signature payload.", "INVALID_SIGNATURE", 400);
    }

    const created = await prisma.signature.create({
      data: {
        userProfileId: authCtx.profile.id,
        label: parsed.data.label,
        kind: parsed.data.kind,
        dataUrl: parsed.data.dataUrl ?? null,
        fontFamily: parsed.data.fontFamily ?? null,
        isDefault: parsed.data.isDefault,
      },
    });

    return NextResponse.json({ ok: true, data: created }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const id = request.nextUrl.searchParams.get("id");
    if (!id) {
      throw new ValidationError("Missing signature id.", "MISSING_ID", 400);
    }
    const sig = await prisma.signature.findUnique({ where: { id } });
    if (!sig || sig.userProfileId !== authCtx.profile.id) {
      throw new ValidationError("Signature not found.", "NOT_FOUND", 404);
    }
    await prisma.signature.delete({ where: { id } });
    return NextResponse.json({ ok: true, data: { deletedId: id } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
