import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, FileCheck2, Scale, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Terms & Conditions",
  description:
    "Terms and Conditions governing the use of EKASAAR PDF, document conversion, image, OCR, and AI tools.",
};

const LAST_UPDATED = "December 13, 2026";

const SECTIONS = [
  {
    title: "1. Acceptance of Terms",
    body: [
      "By accessing or using EKASAAR (whether in Guest Mode or with an authenticated AngkorGate IAM account), you agree to be bound by these Terms & Conditions and our Privacy Policy.",
      "If you are using the platform on behalf of an organization, you represent that you have authority to bind that organization to these terms.",
    ],
  },
  {
    title: "2. Platform Services",
    body: [
      "EKASAAR provides browser-based and worker-processed document productivity tools, including PDF editing, merging, splitting, compression, permanent redaction, electronic signing, document format conversion, image processing, OCR text extraction, and AI background removal.",
      "We may update, enhance, or discontinue individual tools or quota limits from time to time to maintain security, reliability, and service quality.",
    ],
  },
  {
    title: "3. Guest Mode vs. Authenticated Accounts",
    body: [
      "Guest Mode allows immediate use of ordinary document and AI tools without registration via an isolated, signed HTTP-only guest session cookie. Guest uploads and generated outputs are automatically deleted after the configured retention period (1 hour by default).",
      "Authenticated Workspace accounts are provisioned exclusively through AngkorGate IAM using OpenID Connect 1.0 + PKCE. You are responsible for maintaining the security of your AngkorGate credentials, Passkeys, and MFA devices.",
    ],
  },
  {
    title: "4. Acceptable Use",
    body: [
      "You agree not to upload, process, or distribute files that contain malware, viruses, or malicious scripts, or content that violates applicable laws, intellectual property rights, or third-party privacy rights.",
      "You may not attempt to bypass file-size limits, rate limits, magic-byte validation, or worker isolation controls, nor use automated scraping or abuse the processing pipeline.",
    ],
  },
  {
    title: "5. Your Content & Intellectual Property",
    body: [
      "You retain full ownership and all intellectual property rights to the documents, images, and signatures you upload to EKASAAR.",
      "You grant EKASAAR a limited, temporary license solely to process, convert, store, and deliver your files back to you as requested by your actions on the platform.",
    ],
  },
  {
    title: "6. Electronic Signatures & Redactions",
    body: [
      "Electronic signature tools are provided for convenience. You are responsible for verifying whether an electronic signature meets the legal or regulatory requirements for your specific jurisdiction and transaction.",
      "Permanent Redact PDF applies content-stream redactions to remove underlying text and graphics, but you should always inspect the resulting document before sharing sensitive records.",
    ],
  },
  {
    title: "7. Disclaimers & Limitation of Liability",
    body: [
      "EKASAAR is provided on an \"as-is\" and \"as-available\" basis. While we strive for accurate conversions, OCR extraction, and reliable storage, we do not warrant uninterrupted availability or error-free output for every file format.",
      "To the maximum extent permitted by law, EKASAAR shall not be liable for any indirect, incidental, special, or consequential damages, or for loss of temporary Guest Mode files after their scheduled retention expiry.",
    ],
  },
  {
    title: "8. Changes to These Terms",
    body: [
      "We may revise these Terms & Conditions periodically. Material updates will be reflected by updating the effective date at the top of this page. Continued use of EKASAAR after changes take effect constitutes acceptance of the updated terms.",
    ],
  },
];

export default function TermsPage() {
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
            <Scale className="h-3.5 w-3.5 text-primary" />
            Legal Agreement
          </Badge>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Terms &amp; Conditions
          </h1>
          <p className="text-sm text-muted-foreground">
            Last updated: <span className="font-medium text-foreground">{LAST_UPDATED}</span>
          </p>
        </div>
      </div>

      <Card className="border-primary/20 bg-primary/[0.03] p-5">
        <div className="flex items-start gap-3">
          <FileCheck2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <div className="space-y-1 text-sm">
            <p className="font-semibold text-foreground">Summary of Key Points</p>
            <p className="text-muted-foreground leading-relaxed">
              You keep 100% ownership of your files. Guest Mode files auto-delete after 1 hour;
              authenticated accounts use AngkorGate IAM for secure sign-in and persistent storage.
              Please also review our{" "}
              <Link href="/privacy" className="font-medium text-primary underline underline-offset-4">
                Privacy Policy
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
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
          EKASAAR &bull; Document &amp; AI Suite
        </span>
        <div className="flex items-center gap-4">
          <Link href="/privacy" className="font-medium text-primary hover:underline">
            Read Privacy Policy
          </Link>
          <Link href="/signup" className="font-medium text-foreground hover:underline">
            Create Free Account
          </Link>
        </div>
      </div>
    </div>
  );
}
