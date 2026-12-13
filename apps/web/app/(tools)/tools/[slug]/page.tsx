import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TOOL_REGISTRY, getToolBySlug, type ToolCategorySlug } from "@ekasaar/shared";
import { prisma } from "@ekasaar/database";
import { ToolWorkspace } from "@/components/tools/tool-workspace";
import { getAuthenticatedUser } from "@/lib/authorization/rbac";
import { getActiveGuestPolicy } from "@/lib/guest/session";

const CATEGORY_AMBIENT_GLOW: Record<ToolCategorySlug, string> = {
  "pdf-organize": "from-rose-500/8 via-rose-500/2 to-transparent dark:from-rose-500/12",
  "pdf-edit": "from-violet-500/8 via-violet-500/2 to-transparent dark:from-violet-500/12",
  "pdf-convert": "from-sky-500/8 via-sky-500/2 to-transparent dark:from-sky-500/12",
  "pdf-security": "from-amber-500/8 via-amber-500/2 to-transparent dark:from-amber-500/12",
  "pdf-optimize": "from-emerald-500/8 via-emerald-500/2 to-transparent dark:from-emerald-500/12",
  convert: "from-cyan-500/8 via-cyan-500/2 to-transparent dark:from-cyan-500/12",
  images: "from-fuchsia-500/8 via-fuchsia-500/2 to-transparent dark:from-fuchsia-500/12",
  ai: "from-purple-500/8 via-purple-500/2 to-transparent dark:from-purple-500/12",
  ocr: "from-lime-500/8 via-lime-500/2 to-transparent dark:from-lime-500/12",
};

export async function generateStaticParams() {
  return TOOL_REGISTRY.map((tool) => ({ slug: tool.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const tool = getToolBySlug(slug);
  if (!tool) {
    return { title: "Tool Not Found" };
  }
  return {
    title: tool.name,
    description: tool.description,
  };
}

async function DynamicToolWorkspaceLoader({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const staticTool = getToolBySlug(slug);
  if (!staticTool) {
    notFound();
  }

  const [dbTool, authUser, guestPolicy] = await Promise.all([
    prisma.tool.findUnique({ where: { slug } }).catch(() => null),
    getAuthenticatedUser().catch(() => null),
    getActiveGuestPolicy().catch(() => null),
  ]);
  const relatedTools = staticTool.relatedTools
    .map((relSlug) => getToolBySlug(relSlug))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  const baseMaxFileSizeBytes = dbTool
    ? Number(dbTool.maxFileSizeBytes)
    : staticTool.maxFileSizeBytes;
  const baseMaxFilesCount = dbTool ? dbTool.maxFilesCount : staticTool.maxFilesCount;
  const effectiveMaxFileSizeBytes =
    !authUser && guestPolicy
      ? Math.min(baseMaxFileSizeBytes, Number(guestPolicy.maxFileSizeBytes))
      : baseMaxFileSizeBytes;
  const effectiveMaxFilesCount =
    !authUser && guestPolicy
      ? Math.min(baseMaxFilesCount, guestPolicy.maxFilesPerJob)
      : baseMaxFilesCount;

  const ambientGlow =
    CATEGORY_AMBIENT_GLOW[staticTool.categorySlug] ?? CATEGORY_AMBIENT_GLOW["pdf-convert"];

  return (
    <div className="relative min-h-[calc(100vh-4rem)] w-full overflow-x-clip">
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b ${ambientGlow}`}
      />
      <div className="relative z-10">
        <ToolWorkspace
          key={staticTool.slug}
          tool={staticTool}
          relatedTools={relatedTools}
          effectiveAccessLevel={dbTool ? dbTool.accessLevel : staticTool.accessLevel}
          effectiveGuestEnabled={dbTool ? dbTool.guestEnabled : staticTool.guestEnabled}
          effectiveMaxFileSizeBytes={effectiveMaxFileSizeBytes}
          effectiveMaxFilesCount={effectiveMaxFilesCount}
          isToolEnabled={dbTool ? dbTool.isEnabled : true}
        />
      </div>
    </div>
  );
}

export default function ToolDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[calc(100vh-4rem)] w-full flex-col">
          {/* Top Bar Skeleton */}
          <div className="flex items-center justify-between gap-4 border-b border-border/70 bg-card/70 px-4 py-3 backdrop-blur-sm sm:px-6">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 animate-pulse rounded-xl bg-secondary" />
              <div className="space-y-1.5">
                <div className="h-3 w-28 animate-pulse rounded bg-secondary" />
                <div className="h-5 w-48 animate-pulse rounded-md bg-secondary" />
              </div>
            </div>
            <div className="hidden sm:flex items-center gap-2">
              <div className="h-6 w-20 animate-pulse rounded-full bg-secondary" />
              <div className="h-6 w-24 animate-pulse rounded-full bg-secondary" />
              <div className="h-7 w-24 animate-pulse rounded-lg bg-secondary" />
            </div>
          </div>

          {/* Workspace Stage Skeleton */}
          <div className="flex flex-1 flex-col gap-4 p-4 sm:p-6 lg:flex-row">
            <div className="flex-1 animate-pulse rounded-2xl border border-border/60 bg-card/60 min-h-[360px]" />
            <div className="w-full lg:w-88 shrink-0 animate-pulse rounded-2xl border border-border/60 bg-card/60 min-h-[360px]" />
          </div>
        </div>
      }
    >
      <DynamicToolWorkspaceLoader params={params} />
    </Suspense>
  );
}
