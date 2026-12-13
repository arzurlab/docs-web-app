import { NextResponse, type NextRequest } from "next/server";
import { getAppConfig } from "@ekasaar/config";
import { prisma } from "@ekasaar/database";
import { getAuthenticatedUser } from "@/lib/authorization/rbac";
import { getExistingGuestSession } from "@/lib/guest/session";

export async function GET(request: NextRequest): Promise<Response> {
  const cfg = getAppConfig();
  let authCtx = null;
  let authUpstreamError: string | null = null;

  try {
    authCtx = await getAuthenticatedUser(request);
  } catch (err) {
    authUpstreamError = err instanceof Error ? err.message : "Auth service unreachable";
  }

  const guestSession = await getExistingGuestSession(request);
  let transferableGuestFilesCount = 0;

  if (guestSession && (!guestSession.transferredToUserId || (authCtx && guestSession.transferredToUserId === authCtx.profile.id))) {
    transferableGuestFilesCount = await prisma.file.count({
      where: {
        guestSessionId: guestSession.id,
        ownerUserId: null,
        isDeleted: false,
      },
    });
  }

  return NextResponse.json({
    ok: true,
    data: {
      isAuthenticated: Boolean(authCtx),
      authUpstreamError,
      accountPortalUrl: `${cfg.angkorGate.consoleUrl}/account`,
      user: authCtx
        ? {
            id: authCtx.profile.id,
            angkorGateSubject: authCtx.profile.angkorGateSubject,
            email: authCtx.profile.email,
            displayName: authCtx.profile.displayName,
            avatarUrl: authCtx.profile.avatarUrl,
            applicationRole: authCtx.profile.applicationRole,
            idpRoles: authCtx.profile.idpRoles,
            storageQuotaBytes: Number(authCtx.profile.storageQuotaBytes),
            dailyJobQuota: authCtx.profile.dailyJobQuota,
          }
        : null,
      guest: guestSession
        ? {
            id: guestSession.id,
            expiresAt: guestSession.expiresAt.toISOString(),
            transferableFilesCount: transferableGuestFilesCount,
          }
        : null,
    },
  });
}
