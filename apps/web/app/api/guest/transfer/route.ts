import { NextResponse, type NextRequest } from "next/server";
import { GuestTransferSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";
import { getExistingGuestSession, transferGuestSessionToAccount } from "@/lib/guest/session";
import { recordAuditLog } from "@/lib/security/audit";

export async function POST(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const guestSession = await getExistingGuestSession(request);

    if (!guestSession) {
      throw new ValidationError("No active guest session found to transfer.", "NO_GUEST_SESSION", 404);
    }

    const raw = await request.json().catch(() => ({}));
    const parsed = GuestTransferSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationError("Invalid transfer payload.", "INVALID_PAYLOAD", 400);
    }

    const result = await transferGuestSessionToAccount({
      guestSessionId: guestSession.id,
      userProfileId: authCtx.profile.id,
      fileIds: parsed.data.fileIds,
      transferAll: parsed.data.transferAll,
    });

    await recordAuditLog({
      actorUserId: authCtx.profile.id,
      actorSubject: authCtx.profile.angkorGateSubject,
      actorRole: authCtx.profile.applicationRole,
      action: "guest.session.transferred",
      targetType: "GuestSession",
      targetId: guestSession.id,
      afterJson: result,
      request,
    });

    return NextResponse.json({
      ok: true,
      data: result,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
