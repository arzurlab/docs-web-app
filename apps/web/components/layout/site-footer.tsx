import Link from "next/link";
import { Lock, ShieldCheck, Zap } from "lucide-react";
import { BrandLogo } from "@/components/layout/brand-logo";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-card/80">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-14">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-12">
          <div className="lg:col-span-5 space-y-4">
            <Link href="/" className="inline-flex items-center gap-2.5">
              <BrandLogo />
            </Link>
            <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
              Production PDF, document conversion, image, OCR, and AI background removal platform.
              Use ordinary tools immediately in Guest Mode or sign in via AngkorGate IAM for
              persistent cloud workspaces.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs font-medium text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                Magic-Byte Verified
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 text-primary" />
                AngkorGate OIDC + PKCE
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-500" />
                Auto 1h Guest Cleanup
              </span>
            </div>
          </div>

          <div className="lg:col-span-2">
            <h4 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-foreground">
              PDF Suite
            </h4>
            <ul className="space-y-2.5 text-sm text-muted-foreground">
              <li>
                <Link href="/tools/merge-pdf" className="transition-colors hover:text-foreground">
                  Merge PDF
                </Link>
              </li>
              <li>
                <Link href="/tools/split-pdf" className="transition-colors hover:text-foreground">
                  Split PDF
                </Link>
              </li>
              <li>
                <Link href="/tools/compress-pdf" className="transition-colors hover:text-foreground">
                  Compress PDF
                </Link>
              </li>
              <li>
                <Link href="/tools/edit-pdf" className="transition-colors hover:text-foreground">
                  PDF Editor
                </Link>
              </li>
              <li>
                <Link href="/tools/sign-pdf" className="transition-colors hover:text-foreground">
                  Sign PDF
                </Link>
              </li>
              <li>
                <Link href="/tools/redact-pdf" className="transition-colors hover:text-foreground">
                  Permanent Redact
                </Link>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-3">
            <h4 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-foreground">
              Convert &amp; AI
            </h4>
            <ul className="space-y-2.5 text-sm text-muted-foreground">
              <li>
                <Link href="/tools/pdf-to-word" className="transition-colors hover:text-foreground">
                  PDF to Word
                </Link>
              </li>
              <li>
                <Link href="/tools/word-to-pdf" className="transition-colors hover:text-foreground">
                  Word to PDF
                </Link>
              </li>
              <li>
                <Link
                  href="/tools/universal-converter"
                  className="transition-colors hover:text-foreground"
                >
                  Universal Converter
                </Link>
              </li>
              <li>
                <Link
                  href="/tools/remove-background"
                  className="transition-colors hover:text-foreground"
                >
                  AI Background Removal
                </Link>
              </li>
              <li>
                <Link href="/tools/ocr-extract" className="transition-colors hover:text-foreground">
                  OCR &amp; Searchable PDF
                </Link>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-2">
            <h4 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-foreground">
              Platform
            </h4>
            <ul className="space-y-2.5 text-sm text-muted-foreground">
              <li>
                <Link href="/tools" className="transition-colors hover:text-foreground">
                  All 43 Tools
                </Link>
              </li>
              <li>
                <Link href="/signup" className="transition-colors hover:text-foreground">
                  Create Account
                </Link>
              </li>
              <li>
                <Link href="/dashboard" className="transition-colors hover:text-foreground">
                  User Workspace
                </Link>
              </li>
              <li>
                <Link href="/login" className="transition-colors hover:text-foreground">
                  AngkorGate Sign In
                </Link>
              </li>
              <li>
                <Link href="/terms" className="transition-colors hover:text-foreground">
                  Terms &amp; Conditions
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="transition-colors hover:text-foreground">
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-center justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row">
          <p>&copy; 2026 EKASAAR. Identity &amp; SSO powered exclusively by AngkorGate IAM.</p>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/terms" className="transition-colors hover:text-foreground">
              Terms &amp; Conditions
            </Link>
            <Link href="/privacy" className="transition-colors hover:text-foreground">
              Privacy Policy
            </Link>
            <span>Private Encrypted Storage &bull; Isolated Worker Execution</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
