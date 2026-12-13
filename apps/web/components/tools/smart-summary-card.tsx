"use client";

import React, { useState } from "react";
import { Check, Copy, Download, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

export interface SmartSummaryCardProps {
  fileId: string;
  extension: string;
  downloadUrl: string;
}

interface SummarizeResponseData {
  summary: string;
  keyPoints: string[];
  suggestedFilename: string;
  wordCount: number;
}

const SUMMARIZABLE_EXTENSIONS = new Set([
  "pdf",
  "docx",
  "txt",
  "md",
  "html",
  "rtf",
  "odt",
  "csv",
  "json",
]);

export function canSummarizeExtension(ext: string): boolean {
  return SUMMARIZABLE_EXTENSIONS.has(ext.toLowerCase().replace(/^\./, ""));
}

export function SmartSummaryCard({
  fileId,
  extension,
  downloadUrl,
}: SmartSummaryCardProps) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SummarizeResponseData | null>(null);
  const [copied, setCopied] = useState(false);

  if (!canSummarizeExtension(extension)) {
    return null;
  }

  async function handleSummarize() {
    setLoading(true);
    try {
      const res = await fetch("/api/ai/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json?.error?.message ?? "Failed to summarize document.");
      }
      setResult(json.data as SummarizeResponseData);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Unable to summarize document.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyFilename() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.suggestedFilename);
      setCopied(true);
      toast.success("Suggested filename copied.");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy filename.");
    }
  }

  return (
    <div className="mt-6 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Smart Document Summary &amp; Rename
            </p>
            <p className="text-[11px] text-muted-foreground">
              Extract key takeaways and a clean title/date filename offline
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant={result ? "outline" : "secondary"}
          size="sm"
          disabled={loading}
          onClick={handleSummarize}
          className="h-8 gap-1.5 rounded-xl text-xs"
        >
          {loading ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Analyzing...
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              {result ? "Re-analyze" : "Summarize & Suggest Name"}
            </>
          )}
        </Button>
      </div>

      {result && (
        <div className="mt-3 space-y-3 rounded-2xl border border-border/80 bg-secondary/25 p-4 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Suggested Name:
              </span>
              <code className="rounded-lg border border-border bg-background px-2.5 py-1 font-mono text-xs font-medium text-foreground">
                {result.suggestedFilename}
              </code>
              <Badge variant="secondary" className="rounded-full text-[10px]">
                {result.wordCount} words
              </Badge>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyFilename}
                className="h-7 gap-1 rounded-lg px-2.5 text-[11px]"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                asChild
                className="h-7 gap-1 rounded-lg px-2.5 text-[11px]"
              >
                <a href={downloadUrl} download={result.suggestedFilename}>
                  <Download className="h-3 w-3" />
                  Save as Suggested
                </a>
              </Button>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-foreground">{result.summary}</p>

          {result.keyPoints.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Key Points
              </p>
              <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                {result.keyPoints.map((pt, i) => (
                  <li key={i} className="leading-relaxed">
                    {pt}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
