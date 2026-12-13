import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { UpdateUserPreferenceSchema, ValidationError } from "@ekasaar/validation";
import { apiErrorResponse } from "@/lib/auth/actor";
import { requireAuthenticatedUser } from "@/lib/authorization/rbac";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const authCtx = await requireAuthenticatedUser(request);
    const pref = await prisma.userPreference.upsert({
      where: { userProfileId: authCtx.profile.id },
      update: {},
      create: {
        userProfileId: authCtx.profile.id,
        theme: "system",
        defaultOutputFormat: "pdf",
        autoSaveToWorkspace: true,
        ocrLanguages: "eng",
      },
    });

    return NextResponse.json({ ok: true, data: pref });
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
      throw new ValidationError("Invalid settings payload.", "INVALID_PAYLOAD", 400);
    }

    if (parsed.data.displayName) {
      await prisma.userProfile.update({
        where: { id: authCtx.profile.id },
        data: { displayName: parsed.data.displayName },
      });
    }

    const pref = await prisma.userPreference.upsert({
      where: { userProfileId: authCtx.profile.id },
      update: {
        ...(parsed.data.theme ? { theme: parsed.data.theme } : {}),
        ...(parsed.data.defaultOutputFormat
          ? { defaultOutputFormat: parsed.data.defaultOutputFormat }
          : {}),
        ...(parsed.data.autoSaveToWorkspace !== undefined
          ? { autoSaveToWorkspace: parsed.data.autoSaveToWorkspace }
          : {}),
        ...(parsed.data.ocrLanguages ? { ocrLanguages: parsed.data.ocrLanguages } : {}),
        ...(parsed.data.emailNotifications !== undefined
          ? { emailNotifications: parsed.data.emailNotifications }
          : {}),
      },
      create: {
        userProfileId: authCtx.profile.id,
        theme: parsed.data.theme ?? "system",
        defaultOutputFormat: parsed.data.defaultOutputFormat ?? "pdf",
        autoSaveToWorkspace: parsed.data.autoSaveToWorkspace ?? true,
        ocrLanguages: parsed.data.ocrLanguages ?? "eng",
        emailNotifications: parsed.data.emailNotifications ?? false,
      },
    });

    return NextResponse.json({ ok: true, data: pref });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
