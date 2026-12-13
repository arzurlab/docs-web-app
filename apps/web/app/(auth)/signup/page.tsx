import React, { Suspense } from "react";
import type { Metadata } from "next";
import { AuthPortal } from "@/components/auth/auth-portal";

export const metadata: Metadata = {
  title: "Create Account",
  description:
    "Create a free EKASAAR workspace account via AngkorGate IAM for 2 GB cloud storage, 100 MB uploads, and reusable signatures.",
};

export default function SignupPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" />}>
      <AuthPortal defaultMode="register" />
    </Suspense>
  );
}
