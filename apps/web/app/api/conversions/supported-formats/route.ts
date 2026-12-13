import { NextResponse, type NextRequest } from "next/server";
import { CONVERSION_REGISTRY, getSupportedTargetsForSource } from "@ekasaar/shared";

export async function GET(request: NextRequest): Promise<Response> {
  const source = request.nextUrl.searchParams.get("source")?.trim().toLowerCase();
  if (source) {
    const targets = getSupportedTargetsForSource(source);
    return NextResponse.json({
      ok: true,
      data: {
        sourceFormat: source,
        targets,
      },
    });
  }

  const sources = Array.from(new Set(CONVERSION_REGISTRY.map((p) => p.sourceFormat))).sort();
  const targets = Array.from(new Set(CONVERSION_REGISTRY.map((p) => p.targetFormat))).sort();

  return NextResponse.json({
    ok: true,
    data: {
      totalPairs: CONVERSION_REGISTRY.length,
      sources,
      targets,
      pairs: CONVERSION_REGISTRY,
    },
  });
}
