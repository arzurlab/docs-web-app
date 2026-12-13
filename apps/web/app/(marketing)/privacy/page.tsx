import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Lock, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How EKASAAR collects, processes, protects, and deletes your files and account information.",
};

const LAST_UPDATED = "December 13, 2026";

const SECTIONS = [
  {
    title: "1. Information We Collect",
    body: [
      "Guest Mode: When you use EKASAAR without signing in, we issue an isolated, cryptographically signed HTTP-only guest session cookie. We do not require your name, email address, or password.",
      "Authenticated Workspace: When you sign in or create an account via AngkorGate IAM (OpenID Connect 1.0 + PKCE), we receive standard identity claims such as your AngkorGate subject ID, display name, email address, and profile avatar (if provided). EKASAAR never collects or stores your password.",
      "Usage & Operational Metadata: We record basic processing job metadata (tool used, file size, status, timestamps, and rate-limit counters) to run jobs reliably and prevent abuse.",
    ],
  },
  {
    title: "2. How We Process & Store Your Files",
    body: [
      "All uploaded files are validated with magic-byte verification and stored in private object storage isolated by guest session or authenticated user ID.",
      "Document conversion, OCR, PDF manipulation, and AI background removal run inside isolated processing workers. We do not use your uploaded documents or images to train third-party AI models.",
    ],
  },
  {
    title: "3. File Retention & Automatic Deletion",
    body: [
      "Guest Mode files and generated outputs are automatically purged after 1 hour by default (or the retention window configured by the system administrator).",
      "Authenticated Workspace files remain stored in your private workspace until you delete them. If you choose the 1-click guest file transfer after signing in, eligible files from your current session are moved into your personal workspace.",
    ],
  },
  {
    title: "4. Cookies & Session Security",
    body: [
      "EKASAAR uses strictly necessary HTTP-only cookies to maintain your isolated Guest Mode session, PKCE login transactions, and authenticated OIDC session tokens.",
      "We do not use third-party advertising trackers or sell your browsing activity.",
    ],
  },
  {
    title: "5. Data Sharing",
    body: [
      "We do not sell, rent, or trade your personal information or uploaded documents.",
      "Authentication is handled solely by AngkorGate IAM, and files are stored only within our configured private storage infrastructure.",
    ],
  },
  {
    title: "6. Your Rights & Controls",
    body: [
      "You can download or delete your stored files, saved signatures, and folders directly from your User Workspace dashboard at any time.",
      "You can manage your identity profile, Passkeys, and MFA settings in the AngkorGate Identity Portal, or sign out to revoke active session tokens.",
    ],
  },
  {
    title: "7. Security Measures",
    body: [
      "We protect data in transit using HTTPS/TLS, enforce HMAC-signed guest cookies, verify OIDC tokens with RS256 JWKS, and isolate guest and user storage namespaces.",
    ],
  },
  {
    title: "8. Policy Updates",
    body: [
      "We may update this Privacy Policy as our platform evolves. Any updates will be posted on this page with an updated effective date.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 space-y-8">
      <div className="space-y-4">
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
          <Link href="/">
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
        </Button>

        <div className="space-y-2.5">
          <Badge variant="outline" className="gap-1.5">
            <Lock className="h-3.5 w-3.5 text-primary" />
            Privacy &amp; Data Protection
          </Badge>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Privacy Policy</h1>
          <p className="text-sm text-muted-foreground">
            Last updated: <span className="font-medium text-foreground">{LAST_UPDATED}</span>
          </p>
        </div>
      </div>

      <Card className="border-emerald-500/25 bg-emerald-500/[0.03] p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-foreground">Privacy by Design</p>
            <p className="text-muted-foreground leading-relaxed">
              Your documents are processed in isolated workers, verified by magic bytes, and never
              sold or used for advertising. Guest Mode files auto-expire after 1 hour. See also our{" "}
              <Link href="/terms" className="font-medium text-primary underline underline-offset-4">
                Terms &amp; Conditions
              </Link>
              .
            </p>
          </div>
        </div>
      </Card>

      <div className="space-y-6">
        {SECTIONS.map((section) => (
          <Card key={section.title} className="p-6 space-y-3">
            <h2 className="text-lg font-bold tracking-tight text-foreground">{section.title}</h2>
            <div className="space-y-2.5 text-sm leading-relaxed text-muted-foreground">
              {section.body.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-6 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Lock className="h-4 w-4 text-primary" />
          AngkorGate OIDC + PKCE &bull; Private Storage
        </span>
        <div className="flex items-center gap-4">
          <Link href="/terms" className="font-medium text-primary hover:underline">
            Read Terms &amp; Conditions
          </Link>
          <Link href="/signup" className="font-medium text-foreground hover:underline">
            Create Free Account
          </Link>
        </div>
      </div>
    </div>
  );
}
