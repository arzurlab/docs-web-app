import React, { Suspense } from "react";
import type { Metadata } from "next";
import { AuthPortal } from "@/components/auth/auth-portal";

export const metadata: Metadata = {
  title: "Sign In",
  description: "Sign in to EKASAAR via AngkorGate IAM or continue in Guest Mode.",
};

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <AuthPortal defaultMode="signin" />
    </Suspense>
  );
}
