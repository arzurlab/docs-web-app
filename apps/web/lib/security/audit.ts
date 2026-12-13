import { prisma } from "@ekasaar/database";
import { hashClientIp } from "@/lib/guest/session";

export async function recordAuditLog(params: {
  actorUserId?: string | null;
  actorSubject?: string | null;
  actorRole?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  beforeJson?: unknown;
  afterJson?: unknown;
  request?: Request;
}): Promise<void> {
  const ip =
    params.request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    params.request?.headers.get("x-real-ip") ??
    null;
  const userAgent = params.request?.headers.get("user-agent")?.slice(0, 255) ?? null;

  await prisma.auditLog.create({
    data: {
      actorUserId: params.actorUserId ?? null,
      actorSubject: params.actorSubject ?? null,
      actorRole: params.actorRole ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      beforeJson: (params.beforeJson as object) ?? undefined,
      afterJson: (params.afterJson as object) ?? undefined,
      ipHash: hashClientIp(ip),
      userAgent,
    },
  });
}

export async function recordUserActivity(params: {
  userProfileId?: string | null;
  guestSessionId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  metadataJson?: unknown;
  request?: Request;
}): Promise<void> {
  const ip =
    params.request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    params.request?.headers.get("x-real-ip") ??
    null;

  await prisma.userActivity.create({
    data: {
      userProfileId: params.userProfileId ?? null,
      guestSessionId: params.guestSessionId ?? null,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId ?? null,
      metadataJson: (params.metadataJson as object) ?? undefined,
      ipHash: hashClientIp(ip),
    },
  });
}
