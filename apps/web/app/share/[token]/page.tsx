"use client";

import React, { Suspense, use, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Clock,
  Download,
  FileText,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/primitives";
import { formatBytes } from "@/lib/utils";

interface ShareMeta {
  fileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  expiresAt: string;
  hasPasscode: boolean;
}

function ShareLoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="h-6 w-36 animate-pulse rounded-full bg-secondary" />
      <div className="h-8 w-2/3 animate-pulse rounded-lg bg-secondary" />
      <div className="h-24 w-full animate-pulse rounded-xl bg-secondary" />
    </div>
  );
}

function PublicShareContent({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [loading, setLoading] = useState(true);
  const [meta, setMeta] = useState<ShareMeta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [passcode, setPasscode] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/share/${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((json) => {
        if (!active) return;
        if (json?.ok && json.data) {
          setMeta(json.data);
          setError(null);
        } else {
          setError(json?.error?.message ?? "This share link is invalid or has expired.");
        }
      })
      .catch(() => {
        if (active) setError("Could not load shared file details.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function handleProtectedDownload(e: React.FormEvent) {
    e.preventDefault();
    if (!meta) return;
    setUnlockError(null);
    setDownloading(true);
    try {
      const res = await fetch(`/api/share/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        setUnlockError(json?.error?.message ?? "Incorrect passcode.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = meta.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setUnlockError("Download failed. Please try again.");
    } finally {
      setDownloading(false);
    }
  }

  return loading ? (
    <ShareLoadingSkeleton />
  ) : error || !meta ? (
          <div className="space-y-4 text-center py-6">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-destructive/12 text-destructive">
              <AlertCircle className="h-6 w-6" />
            </div>
            <div className="space-y-1">
              <h1 className="text-xl font-bold tracking-tight">Share Link Unavailable</h1>
              <p className="text-sm text-muted-foreground">{error}</p>
            </div>
            <Button variant="outline" className="rounded-xl" asChild>
              <Link href="/tools">Explore EKASAAR Tools</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="outline" className="gap-1.5 rounded-full px-3 py-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                Signed Share Link
              </Badge>
              <Badge variant="secondary" className="gap-1.5 rounded-full px-3 py-1">
                <Clock className="h-3.5 w-3.5 text-primary" />
                Expires {new Date(meta.expiresAt).toLocaleString()}
              </Badge>
            </div>

            <div className="flex items-start gap-4 rounded-2xl border border-border/75 bg-secondary/40 p-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                <FileText className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h1 className="truncate text-lg font-bold tracking-tight text-foreground">
                  {meta.fileName}
                </h1>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span className="rounded bg-card px-1.5 py-0.5 font-mono uppercase">
                    .{meta.extension}
                  </span>
                  <span>{formatBytes(meta.sizeBytes)}</span>
                  {meta.hasPasscode && (
                    <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                      <Lock className="h-3 w-3" />
                      Passcode Protected
                    </span>
                  )}
                </div>
              </div>
            </div>

            {meta.hasPasscode ? (
              <form onSubmit={handleProtectedDownload} className="space-y-3">
                <label className="block text-xs font-medium text-muted-foreground">
                  Enter passcode to unlock download
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    type="password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter passcode..."
                    required
                    className="h-11 rounded-xl"
                  />
                  <Button
                    type="submit"
                    size="lg"
                    disabled={downloading || !passcode.trim()}
                    className="h-11 shrink-0 rounded-xl"
                  >
                    <Download className="h-4 w-4" />
                    {downloading ? "Verifying..." : "Unlock & Download"}
                  </Button>
                </div>
                {unlockError && (
                  <p className="text-xs font-medium text-destructive">{unlockError}</p>
                )}
              </form>
            ) : (
              <Button size="lg" className="h-11 w-full rounded-xl" asChild>
                <a
                  href={`/api/share/${encodeURIComponent(token)}?download=1`}
                  download={meta.fileName}
                >
                  <Download className="h-4 w-4" />
                  Download File ({formatBytes(meta.sizeBytes)})
                </a>
              </Button>
      )}
    </div>
  );
}

export default function PublicSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <div className="mx-auto flex min-h-[calc(100vh-8rem)] max-w-2xl items-center justify-center px-4 py-12 sm:px-6">
      <Card className="w-full overflow-hidden rounded-2xl border border-border/80 bg-card/90 p-6 shadow-md backdrop-blur-md sm:p-8">
        <Suspense fallback={<ShareLoadingSkeleton />}>
          <PublicShareContent params={params} />
        </Suspense>
      </Card>
    </div>
  );
}
