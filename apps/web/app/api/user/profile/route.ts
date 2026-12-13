import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import { UpdateUserPreferenceSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const cfg = getAppConfig();
    const pref = await prisma.userPreference.findUnique({
      where: { userProfileId: authCtx.profile.id },
    });

    return NextResponse.json({
      ok: true,
      data: {
        id: authCtx.profile.id,
        angkorGateSubject: authCtx.profile.angkorGateSubject,
        email: authCtx.profile.email,
        displayName: authCtx.profile.displayName,
        avatarUrl: authCtx.profile.avatarUrl,
        applicationRole: authCtx.profile.applicationRole,
        idpRoles: authCtx.profile.idpRoles,
        idpPermissions: authCtx.profile.idpPermissions,
        storageQuotaBytes: Number(authCtx.profile.storageQuotaBytes),
        dailyJobQuota: authCtx.profile.dailyJobQuota,
        lastLoginAt: authCtx.profile.lastLoginAt?.toISOString() ?? null,
        createdAt: authCtx.profile.createdAt.toISOString(),
        angkorGateAccountUrl: `${cfg.angkorGate.consoleUrl}/account`,
        preference: pref,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function PATCH(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const raw = await request.json();
    const parsed = UpdateUserPreferenceSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid profile update payload.", "INVALID_PAYLOAD", 400);
    }

    const updated = await prisma.userProfile.update({
      where: { id: authCtx.profile.id },
      data: {
        ...(parsed.data.displayName ? { displayName: parsed.data.displayName } : {}),
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        id: updated.id,
        displayName: updated.displayName,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
