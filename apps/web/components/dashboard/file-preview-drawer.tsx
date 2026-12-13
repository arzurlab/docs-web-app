"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Lock,
  Scissors,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { formatBytes } from "@/lib/utils";

export interface PreviewableFile {
  id: string;
  name: string;
  extension?: string;
  mimeType?: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl?: string;
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "webp", "gif", "avif", "svg"]);
const TEXT_EXTS = new Set([
  "txt",
  "md",
  "json",
  "csv",
  "tsv",
  "yaml",
  "yml",
  "xml",
  "html",
  "log",
]);

export function FilePreviewDrawer({
  file,
  onClose,
}: {
  file: PreviewableFile | null;
  onClose: () => void;
}) {
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [loadingText, setLoadingText] = useState(false);

  const [expiresIn, setExpiresIn] = useState<"1h" | "24h" | "7d">("24h");
  const [passcode, setPasscode] = useState("");
  const [creatingShare, setCreatingShare] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const ext = useMemo(() => {
    if (!file) return "";
    return (file.extension || file.name.split(".").pop() || "").toLowerCase();
  }, [file]);

  const isPdf = ext === "pdf" || file?.mimeType === "application/pdf";
  const isImage = IMAGE_EXTS.has(ext) || Boolean(file?.mimeType?.startsWith("image/"));
  const isText = TEXT_EXTS.has(ext) || Boolean(file?.mimeType?.startsWith("text/"));
  const inlineUrl = file ? (file.previewUrl ?? `${file.downloadUrl}?inline=1`) : "";

  useEffect(() => {
    if (!file) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [file, onClose]);

  useEffect(() => {
    if (!file || !isText) return;
    let active = true;
    const controller = new AbortController();
    Promise.resolve().then(() => {
      if (active) {
        setLoadingText(true);
        setTextPreview(null);
      }
    });
    fetch(inlineUrl, { signal: controller.signal })
      .then((r) => r.text())
      .then((txt) => {
        if (!active) return;
        setTextPreview(txt.length > 30_000 ? `${txt.slice(0, 30_000)}\n\n… (truncated)` : txt);
      })
      .catch(() => {
        if (active) setTextPreview("Could not load text preview.");
      })
      .finally(() => {
        if (active) setLoadingText(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [file, isText, inlineUrl]);

  if (!file) return null;

  const quickActions = isPdf
    ? [
        { label: "Edit PDF", href: `/tools/edit-pdf?sourceFileId=${file.id}` },
        { label: "Sign PDF", href: `/tools/sign-pdf?sourceFileId=${file.id}` },
        { label: "Split PDF", href: `/tools/split-pdf?sourceFileId=${file.id}` },
        { label: "Compress", href: `/tools/compress-pdf?sourceFileId=${file.id}` },
        { label: "Convert", href: `/tools/universal-converter?sourceFileId=${file.id}` },
      ]
    : isImage
      ? [
          { label: "Edit Image", href: `/tools/edit-image?sourceFileId=${file.id}` },
          { label: "Remove BG", href: `/tools/remove-background?sourceFileId=${file.id}` },
          { label: "Compress", href: `/tools/compress-image?sourceFileId=${file.id}` },
          { label: "Convert", href: `/tools/universal-converter?sourceFileId=${file.id}` },
        ]
      : [{ label: "Convert", href: `/tools/universal-converter?sourceFileId=${file.id}` }];

  async function handleCreateShareLink() {
    if (!file) return;
    setCreatingShare(true);
    setShareUrl(null);
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileId: file.id,
          expiresIn,
          passcode: passcode.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error?.message ?? "Failed to create share link.");
      }
      setShareUrl(json.data.shareUrl);
      toast.success("Share link created.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create share link.");
    } finally {
      setCreatingShare(false);
    }
  }

  async function handleCopyShareUrl() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    toast.success("Share link copied to clipboard.");
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.name}`}
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-border/80 bg-card/95 shadow-2xl backdrop-blur-xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border/75 px-5 py-4">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-bold text-foreground">{file.name}</h2>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono uppercase">.{ext || "file"}</span>
                <span>&bull;</span>
                <span>{formatBytes(file.sizeBytes)}</span>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" variant="outline" className="h-8 rounded-lg text-xs" asChild>
              <a href={file.downloadUrl} download={file.name}>
                <Download className="h-3.5 w-3.5" />
                Download
              </a>
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Close preview"
              onClick={onClose}
              className="h-8 w-8 rounded-lg"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Preview Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="h-[340px] sm:h-[400px] w-full overflow-hidden rounded-2xl border border-border/80 bg-secondary/35">
            {isPdf ? (
              <iframe
                src={inlineUrl}
                title={file.name}
                className="h-full w-full bg-white"
              />
            ) : isImage ? (
              <div className="flex h-full w-full items-center justify-center p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={inlineUrl}
                  alt={file.name}
                  className="max-h-full max-w-full rounded-lg object-contain shadow-sm"
                />
              </div>
            ) : isText ? (
              <div className="h-full overflow-auto p-4">
                {loadingText ? (
                  <p className="text-xs text-muted-foreground">Loading text preview...</p>
                ) : (
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-foreground">
                    {textPreview}
                  </pre>
                )}
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-secondary text-muted-foreground">
                  <FileText className="h-6 w-6" />
                </div>
                <p className="text-sm font-medium text-foreground">
                  Inline preview is not available for .{ext || "this"} files
                </p>
                <Button size="sm" variant="outline" className="rounded-xl" asChild>
                  <a href={file.downloadUrl} download={file.name}>
                    <Download className="h-3.5 w-3.5" />
                    Download to View
                  </a>
                </Button>
              </div>
            )}
          </div>

          {/* 1-Click Send to Tool */}
          <div className="space-y-2.5 rounded-2xl border border-border/75 bg-secondary/30 p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Send className="h-3.5 w-3.5 text-primary" />
              Send to Tool
            </div>
            <div className="flex flex-wrap gap-2">
              {quickActions.map((action) => (
                <Button
                  key={action.href}
                  size="sm"
                  variant="outline"
                  className="h-8 rounded-xl bg-card/90 text-xs"
                  asChild
                >
                  <Link href={action.href} onClick={onClose}>
                    {action.label === "Split PDF" ? (
                      <Scissors className="h-3 w-3 text-rose-500" />
                    ) : (
                      <Sparkles className="h-3 w-3 text-primary" />
                    )}
                    {action.label}
                  </Link>
                </Button>
              ))}
            </div>
          </div>

          {/* Create Shareable Download Link */}
          <div className="space-y-3 rounded-2xl border border-border/75 bg-secondary/30 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                <Link2 className="h-3.5 w-3.5 text-primary" />
                Create Share Link
              </div>
              <Badge variant="outline" className="text-[10px]">
                HMAC Signed
              </Badge>
            </div>

            <div className="grid gap-2 sm:grid-cols-[120px_1fr_auto]">
              <select
                value={expiresIn}
                onChange={(e) => setExpiresIn(e.target.value as "1h" | "24h" | "7d")}
                aria-label="Share link expiration"
                className="h-9 rounded-xl border border-input bg-card px-2.5 text-xs"
              >
                <option value="1h">1 hour</option>
                <option value="24h">24 hours</option>
                <option value="7d">7 days</option>
              </select>

              <div className="relative">
                <Lock className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Optional passcode (min 3 chars)"
                  className="h-9 rounded-xl pl-8 text-xs"
                />
              </div>

              <Button
                type="button"
                size="sm"
                disabled={creatingShare}
                onClick={handleCreateShareLink}
                className="h-9 rounded-xl text-xs"
              >
                {creatingShare ? "Creating..." : "Create Link"}
              </Button>
            </div>

            {shareUrl && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs">
                <input
                  readOnly
                  value={shareUrl}
                  aria-label="Generated share URL"
                  className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-foreground focus:outline-none"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleCopyShareUrl}
                  className="h-7 shrink-0 rounded-lg text-[11px]"
                >
                  {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copied ? "Copied" : "Copy"}
                </Button>
                <Button size="sm" variant="outline" className="h-7 shrink-0 rounded-lg text-[11px]" asChild>
                  <a href={shareUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
