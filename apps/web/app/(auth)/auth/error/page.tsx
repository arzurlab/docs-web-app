"use client";

import React, { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertOctagon, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

function AuthErrorContent() {
  const searchParams = useSearchParams();
  const reason = searchParams.get("reason") ?? "unknown_error";
  const detail = searchParams.get("detail");

  return (
    <div className="mx-auto flex min-h-[65vh] max-w-lg items-center px-4 py-12">
      <Card className="w-full p-7 space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-destructive/10 text-destructive">
            <AlertOctagon className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold">AngkorGate Authentication Error</h1>
            <p className="font-mono text-xs text-muted-foreground">Code: {reason}</p>
          </div>
        </div>

        <p className="text-sm leading-relaxed text-muted-foreground">
          {detail ??
            "EKASAAR could not complete OpenID Connect authentication with AngkorGate IAM. For security, EKASAAR never falls back to local password login."}
        </p>

        <div className="rounded-xl bg-secondary/60 p-3.5 text-xs text-muted-foreground space-y-1">
          <p className="font-semibold text-foreground">Guest Mode Remains Available</p>
          <p>
            You can continue using all public PDF, conversion, image, and OCR tools in Guest Mode
            even while the identity provider is offline or being configured.
          </p>
        </div>

        <div className="flex flex-wrap gap-3 pt-1">
          <Button asChild>
            <Link href="/login">
              <RotateCcw className="h-4 w-4" />
              Try Sign In Again
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/tools">Use Guest Mode Tools</Link>
          </Button>
        </div>
      </Card>
    </div>
  );
}

export default function AuthErrorPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <AuthErrorContent />
    </Suspense>
  );
}
