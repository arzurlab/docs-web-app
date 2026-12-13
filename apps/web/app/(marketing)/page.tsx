import Link from "next/link";
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  FolderKanban,
  KeyRound,
  Lock,
  ScanText,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { CONVERSION_REGISTRY, TOOL_REGISTRY } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { HomeQuickLaunchpad } from "@/components/marketing/home-quick-launchpad";

const FAQ_ITEMS = [
  {
    q: "Can I use EKASAAR without creating an account?",
    a: "Yes. Every ordinary PDF, document conversion, image editing, OCR, and AI background removal tool works immediately in Guest Mode using an isolated, cryptographically signed HTTP-only guest session cookie.",
  },
  {
    q: "How does authentication work when I sign in?",
    a: "EKASAAR uses AngkorGate IAM exclusively via OpenID Connect 1.0 Authorization Code Flow with PKCE S256 and RS256 JWKS verification. EKASAAR never stores passwords or operates a separate local login system.",
  },
  {
    q: "How long are guest files retained?",
    a: "Guest uploads and generated outputs are stored in private storage for 1 hour by default (configurable in the Admin Control Plane) and are automatically purged by the cleanup worker. If you sign in with AngkorGate during your session, you can explicitly choose to transfer your guest files into your permanent workspace.",
  },
  {
    q: "Does Permanent Redact PDF actually remove underlying text?",
    a: "Yes. Unlike simple black-box overlays, Permanent Redact PDF executes PyMuPDF content-stream redactions (`apply_redactions`) that scrub underlying text glyphs, vector paths, and overlapping image pixels.",
  },
  {
    q: "How does AI Background Removal work?",
    a: "Background removal runs on a dedicated AI segmentation worker (`ai-background-removal-jobs`) supporting neural `rembg` (BiRefNet / RMBG / U2Net ONNX) or configured HTTP inference endpoints. It never simulates or fakes results when an AI engine is offline.",
  },
];

export default function HomePage() {
  return (
    <div className="space-y-20 pb-24">
      {/* Hero + Quick Launcher + Above-the-Fold Color-Coded Tool Grid */}
      <section className="relative overflow-hidden border-b border-border/75 bg-gradient-to-b from-primary/[0.06] via-background to-background pt-12 pb-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-32 left-1/2 h-96 w-[44rem] -translate-x-1/2 rounded-full bg-primary/10 blur-3xl dark:bg-primary/15"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-12 right-1/4 h-72 w-72 rounded-full bg-violet-500/8 blur-3xl dark:bg-violet-500/12"
        />

        <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 space-y-9">
          <div className="mx-auto max-w-3xl text-center space-y-5">
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Badge
                variant="secondary"
                className="gap-1.5 rounded-full border border-border/75 bg-card/80 px-3.5 py-1 text-xs font-medium shadow-2xs backdrop-blur-xs"
              >
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                {TOOL_REGISTRY.length} Real Document &amp; AI Tools
              </Badge>
              <Badge
                variant="outline"
                className="gap-1.5 rounded-full border-border/75 bg-card/80 px-3.5 py-1 text-xs font-medium shadow-2xs backdrop-blur-xs"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                {CONVERSION_REGISTRY.length} Verified Conversion Pairs
              </Badge>
            </div>

            <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-5xl lg:text-[3.25rem] lg:leading-[1.12]">
              Every tool you need to work with{" "}
              <span className="bg-gradient-to-r from-primary via-sky-500 to-violet-600 bg-clip-text text-transparent">
                PDFs, Docs &amp; Images
              </span>
            </h1>
            <p className="mx-auto max-w-2xl text-sm leading-relaxed text-muted-foreground sm:text-base">
              Merge, split, compress, edit, sign, redact, OCR, remove backgrounds, and convert
              files in seconds — <strong className="font-semibold text-foreground">no account required</strong>, with optional{" "}
              <strong className="font-semibold text-foreground">AngkorGate IAM</strong> workspaces for persistent cloud storage.
            </p>
          </div>

          <HomeQuickLaunchpad />
        </div>
      </section>

      {/* Guest Mode vs AngkorGate Account */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 space-y-7">
        <div className="mx-auto max-w-2xl text-center space-y-2">
          <Badge variant="outline" className="rounded-full bg-card/80 px-3 py-0.5 backdrop-blur-xs">
            Flexible Access
          </Badge>
          <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Start instantly as a Guest, or unlock a persistent workspace
          </h2>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-emerald-500/25 bg-card/85 p-7 shadow-xs backdrop-blur-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-emerald-500/40 hover:shadow-md sm:p-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-emerald-500/8 blur-2xl dark:bg-emerald-500/12"
            />
            <div className="relative z-10 space-y-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/12 text-emerald-600 shadow-xs dark:text-emerald-400">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold tracking-tight">Instant Guest Mode</h3>
                  <p className="text-xs text-muted-foreground">Zero registration wall</p>
                </div>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Open EKASAAR and process documents right away. Your anonymous session is
                protected by a signed HTTP-only cookie completely isolated from other visitors.
              </p>
              <ul className="space-y-2.5 text-sm">
                {[
                  "Access all 43 ordinary PDF, conversion, image, OCR & AI tools immediately",
                  "Up to 25 MB per file and 10 files per batch operation by default",
                  "Isolated private storage with automatic 1-hour retention cleanup",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative z-10 pt-6">
              <Button variant="outline" className="rounded-xl" asChild>
                <Link href="/tools">Start Processing as Guest</Link>
              </Button>
            </div>
          </Card>

          <Card className="relative flex flex-col justify-between overflow-hidden rounded-2xl border border-primary/25 bg-card/85 p-7 shadow-xs backdrop-blur-sm transition-all duration-300 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md sm:p-8">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-2xl dark:bg-primary/15"
            />
            <div className="relative z-10 space-y-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-primary/20 bg-primary/12 text-primary shadow-xs">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold tracking-tight">Personal Workspace</h3>
                  <p className="text-xs text-muted-foreground">Powered by AngkorGate IAM</p>
                </div>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Sign in with one click using your AngkorGate IAM identity (OIDC + PKCE S256,
                Passkeys, and MFA) for persistent files, saved signatures, and higher quotas.
              </p>
              <ul className="space-y-2.5 text-sm">
                {[
                  "2 GB persistent private cloud storage with folders, search & favorites",
                  "1-click opt-in transfer of active guest files & history after signing in",
                  "Reusable electronic signatures & higher daily quotas (200 jobs/day)",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2.5">
                    <FolderKanban className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative z-10 flex flex-wrap gap-3 pt-6">
              <Button className="rounded-xl shadow-xs" asChild>
                <a href="/api/auth/login?redirect=/dashboard">
                  <Lock className="h-4 w-4" />
                  Sign In with AngkorGate
                </a>
              </Button>
              <Button variant="outline" className="rounded-xl" asChild>
                <Link href="/signup">Create Free Account</Link>
              </Button>
            </div>
          </Card>
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-4xl px-4 sm:px-6 space-y-6">
        <div className="text-center space-y-2">
          <Badge variant="outline" className="rounded-full bg-card/80 px-3 py-0.5 backdrop-blur-xs">
            Architecture &amp; Privacy
          </Badge>
          <h2 className="text-2xl font-bold tracking-tight">Frequently Asked Questions</h2>
        </div>
        <div className="space-y-3">
          {FAQ_ITEMS.map((item, idx) => (
            <details
              key={item.q}
              open={idx === 0}
              className="group rounded-2xl border border-border/80 bg-card/85 shadow-2xs backdrop-blur-xs transition-all duration-200 open:border-primary/40 open:shadow-xs"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-semibold text-foreground">
                <span>{item.q}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180" />
              </summary>
              <div className="border-t border-border/60 px-5 py-3.5 text-sm leading-relaxed text-muted-foreground">
                {item.a}
              </div>
            </details>
          ))}
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="mx-auto max-w-5xl px-4 sm:px-6">
        <Card className="relative flex flex-col items-center justify-between gap-6 overflow-hidden rounded-2xl border border-primary/25 bg-card/90 p-8 text-center shadow-sm backdrop-blur-md sm:flex-row sm:p-10 sm:text-left">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-16 -top-16 h-56 w-56 rounded-full bg-primary/10 blur-3xl dark:bg-primary/15"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-16 -right-16 h-56 w-56 rounded-full bg-violet-500/10 blur-3xl dark:bg-violet-500/15"
          />
          <div className="relative z-10 space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
              <WandSparkles className="h-4 w-4" />
              Ready right now
            </div>
            <h3 className="text-xl font-bold tracking-tight">Process your first document in seconds</h3>
            <p className="text-sm text-muted-foreground">
              Jump straight into any PDF, conversion, image, or OCR tool without creating an
              account.
            </p>
          </div>
          <div className="relative z-10 flex shrink-0 gap-3">
            <Button size="lg" className="rounded-xl shadow-xs" asChild>
              <Link href="/tools">
                <ScanText className="h-4 w-4" />
                Launch All Tools
              </Link>
            </Button>
          </div>
        </Card>
      </section>
    </div>
  );
}
