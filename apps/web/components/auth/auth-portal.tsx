"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  ExternalLink,
  FolderKanban,
  HardDrive,
  KeyRound,
  Lock,
  PenTool,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const SIGNUP_BENEFITS = [
  {
    icon: HardDrive,
    title: "2 GB Persistent Cloud Storage",
    description: "Keep your files safe in folders with search & favorites instead of 1-hour guest auto-cleanup.",
  },
  {
    icon: Zap,
    title: "Higher File & Daily Quotas",
    description: "Process files up to 100 MB and run 200 jobs/day (compared to 25 MB & 25 jobs/day as Guest).",
  },
  {
    icon: FolderKanban,
    title: "1-Click Guest File Import",
    description: "Already processed documents in Guest Mode? Transfer them straight into your new workspace.",
  },
  {
    icon: PenTool,
    title: "Reusable Signatures & History",
    description: "Save electronic signatures across devices and access your complete processing history.",
  },
];

export function AuthPortal({ defaultMode = "signin" }: { defaultMode?: "signin" | "register" }) {
  const searchParams = useSearchParams();
  const redirect = searchParams.get("redirect") ?? "/dashboard";
  const intentParam = searchParams.get("intent");

  const initialMode = intentParam === "register" ? "register" : defaultMode;
  const [mode, setMode] = useState<"signin" | "register">(initialMode);

  const isRegister = mode === "register";
  const loginHref = `/api/auth/login?redirect=${encodeURIComponent(redirect)}`;

  return (
    <div className="mx-auto flex min-h-[76vh] max-w-4xl items-center px-4 py-12 sm:px-6">
      <div className="grid w-full gap-6 lg:grid-cols-12 lg:items-stretch">
        {/* Left / Primary Auth Card */}
        <Card className="flex flex-col justify-between p-7 space-y-6 lg:col-span-6">
          <div className="space-y-5">
            {/* Mode Switcher */}
            <div className="grid grid-cols-2 rounded-xl bg-secondary p-1">
              <button
                type="button"
                onClick={() => setMode("signin")}
                className={cn(
                  "rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer",
                  !isRegister
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setMode("register")}
                className={cn(
                  "rounded-lg py-2 text-xs font-semibold transition-colors cursor-pointer",
                  isRegister
                    ? "bg-card text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Create Account
              </button>
            </div>

            <div className="space-y-2 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                <KeyRound className="h-6 w-6" />
              </div>
              <Badge variant="outline" className="gap-1">
                <ShieldCheck className="h-3 w-3 text-primary" />
                AngkorGate Single Sign-On
              </Badge>
              <h1 className="text-2xl font-bold tracking-tight">
                {isRegister ? "Create Your Free Workspace" : "Sign In to EKASAAR"}
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Identity, Passkeys, and MFA are managed by <strong>AngkorGate IAM</strong> using
                OpenID Connect 1.0 + PKCE (S256). EKASAAR never collects or stores your password.
              </p>
            </div>

            <div className="space-y-3">
              <Button size="lg" className="w-full" asChild>
                <a href={loginHref}>
                  <Lock className="h-4 w-4" />
                  {isRegister
                    ? "Continue to AngkorGate Registration"
                    : "Continue with AngkorGate IAM"}
                  <ExternalLink className="h-3.5 w-3.5 opacity-75" />
                </a>
              </Button>

              <Button variant="outline" className="w-full" asChild>
                <Link href="/tools">
                  <Sparkles className="h-4 w-4 text-emerald-500" />
                  Continue in Guest Mode (No Login Required)
                </Link>
              </Button>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <div className="rounded-xl bg-secondary/60 p-3.5 text-[11px] leading-relaxed text-muted-foreground">
              <strong>Tip:</strong> Processed files during your current Guest Mode session? After
              signing in through AngkorGate, you will get an optional 1-click choice to import
              eligible guest files into your permanent workspace.
            </div>

            <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
              By {isRegister ? "creating an account" : "signing in"}, you agree to our{" "}
              <Link href="/terms" className="font-medium text-primary underline underline-offset-2">
                Terms &amp; Conditions
              </Link>{" "}
              and{" "}
              <Link href="/privacy" className="font-medium text-primary underline underline-offset-2">
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        </Card>

        {/* Right / Why Sign Up Benefits Card */}
        <Card className="flex flex-col justify-between border-primary/20 bg-primary/[0.03] p-7 space-y-6 lg:col-span-6">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Badge variant="secondary" className="gap-1">
                <Sparkles className="h-3 w-3 text-primary" />
                Free Personal Workspace
              </Badge>
              <h2 className="text-xl font-bold tracking-tight">
                Why create an EKASAAR account?
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Guest Mode is great for quick one-off tasks. Creating a free account unlocks your
                persistent workspace across devices:
              </p>
            </div>

            <div className="space-y-3.5 pt-1">
              {SIGNUP_BENEFITS.map((benefit) => {
                const Icon = benefit.icon;
                return (
                  <div key={benefit.title} className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-foreground">{benefit.title}</p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {benefit.description}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card/80 p-4 space-y-2">
            <p className="text-xs font-semibold text-foreground">Guest Mode vs. Free Account</p>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>Guest: 25 MB / 1h retention</span>
              </div>
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="font-medium text-foreground">Account: 100 MB / 2 GB saved</span>
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
