import { NextResponse } from "next/server";
import { TOOL_CATEGORIES, TOOL_REGISTRY } from "@ekasaar/shared";
import { prisma } from "@ekasaar/database";

export async function GET(): Promise<Response> {
  const dbTools = await prisma.tool.findMany().catch(() => []);
  const dbMap = new Map(dbTools.map((t) => [t.slug, t]));

  const mergedTools = TOOL_REGISTRY.map((t) => {
    const db = dbMap.get(t.slug);
    return {
      ...t,
      isEnabled: db ? db.isEnabled : true,
      guestEnabled: db ? db.guestEnabled : t.guestEnabled,
      accessLevel: db ? db.accessLevel : t.accessLevel,
      maxFileSizeBytes: db ? Number(db.maxFileSizeBytes) : t.maxFileSizeBytes,
      maxFilesCount: db ? db.maxFilesCount : t.maxFilesCount,
    };
  });

  return NextResponse.json({
    ok: true,
    data: {
      categories: TOOL_CATEGORIES,
      tools: mergedTools,
    },
  });
}
