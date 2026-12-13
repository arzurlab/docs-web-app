import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@ekasaar/database";
import { apiErrorResponse } from "@/lib/auth/actor";
import { getExistingGuestSession } from "@/lib/guest/session";

export async function GET(request: NextRequest): Promise<Response> {
  try {
    const guest = await getExistingGuestSession(request);
    if (!guest) {
      return NextResponse.json({
        ok: true,
        data: { items: [] },
      });
    }

    const histories = await prisma.processingHistory.findMany({
      where: { guestSessionId: guest.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: {
        outputFile: true,
        job: {
          select: {
            id: true,
            progress: true,
            stage: true,
            errorMessage: true,
          },
        },
      },
    });

    return NextResponse.json({
      ok: true,
      data: {
        items: histories.map((h) => ({
          id: h.id,
          jobId: h.jobId,
          toolSlug: h.toolSlug,
          toolName: h.toolName,
          inputSummary: h.inputSummary,
          status: h.status,
          durationMs: h.durationMs,
          createdAt: h.createdAt.toISOString(),
          expiresAt: h.expiresAt?.toISOString() ?? null,
          outputFile: h.outputFile && !h.outputFile.isDeleted
            ? {
                id: h.outputFile.id,
                name: h.outputFile.originalName,
                extension: h.outputFile.extension,
                sizeBytes: Number(h.outputFile.sizeBytes),
                downloadUrl: `/api/files/${h.outputFile.id}/download`,
              }
            : null,
          errorMessage: h.job?.errorMessage ?? null,
        })),
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
