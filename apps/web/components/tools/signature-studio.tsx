"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  Eraser,
  FileSignature,
  FileText,
  Link2,
  MousePointerClick,
  PenLine,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { FileDropzone, type StagedLocalFile } from "@/components/tools/file-dropzone";
import { JobProgressPanel } from "@/components/tools/job-progress-panel";
import { useSessionStore } from "@/hooks/use-session-store";
import { cn } from "@/lib/utils";

interface SavedSignatureRecord {
  id: string;
  label: string;
  kind: "DRAWN" | "TYPED" | "UPLOADED";
  dataUrl: string | null;
}

interface DecodedSignRequest {
  page: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  label?: string;
}

function parseInitialSignRequest(): DecodedSignRequest | null {
  if (typeof window === "undefined") return null;
  const rawReq = new URLSearchParams(window.location.search).get("signRequest");
  if (!rawReq) return null;
  try {
    const decoded = JSON.parse(atob(rawReq)) as Partial<DecodedSignRequest>;
    return {
      page: typeof decoded.page === "number" ? decoded.page : 1,
      x: typeof decoded.x === "number" ? decoded.x : undefined,
      y: typeof decoded.y === "number" ? decoded.y : undefined,
      width: typeof decoded.width === "number" ? decoded.width : undefined,
      height: typeof decoded.height === "number" ? decoded.height : undefined,
      label: typeof decoded.label === "string" ? decoded.label : undefined,
    };
  } catch {
    return null;
  }
}

export function SignatureStudio({ maxFileSizeBytes }: { maxFileSizeBytes: number }) {
  const { isAuthenticated } = useSessionStore();
  const [staged, setStaged] = useState<StagedLocalFile[]>([]);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [typedName, setTypedName] = useState("");
  const [sigLabel, setSigLabel] = useState(() => parseInitialSignRequest()?.label || "My Primary Signature");
  const [savedSignatures, setSavedSignatures] = useState<SavedSignatureRecord[]>([]);

  const [pageCount, setPageCount] = useState(1);
  const [targetPage, setTargetPage] = useState(1);
  const [pdfDocVersion, setPdfDocVersion] = useState(0);
  const [placement, setPlacement] = useState(() => {
    const req = parseInitialSignRequest();
    if (req && typeof req.x === "number" && typeof req.y === "number") {
      return {
        x: req.x,
        y: req.y,
        width: req.width ?? 170,
        height: req.height ?? 64,
      };
    }
    return { x: 340, y: 680, width: 170, height: 64 };
  });
  const [pageDimensions, setPageDimensions] = useState({ width: 595, height: 842 });
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sharingLink, setSharingLink] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [incomingSignRequest, setIncomingSignRequest] = useState<{
    page: number;
    label?: string;
  } | null>(() => {
    const req = parseInitialSignRequest();
    return req ? { page: req.page, label: req.label } : null;
  });

  const uploadedSourceIdRef = useRef<{ file: File; fileId: string } | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<unknown>(null);
  const pdfRenderTaskRef = useRef<{ cancel?: () => void } | null>(null);
  const isDrawingRef = useRef(false);

  const pdfFile = staged[0]?.file ?? null;

  useEffect(() => {
    if (!isAuthenticated) return;
    fetch("/api/signatures")
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok) setSavedSignatures(json.data.signatures ?? []);
      })
      .catch(() => undefined);
  }, [isAuthenticated]);

  useEffect(() => {
    const sourceFileId = new URLSearchParams(window.location.search).get("sourceFileId");
    if (!sourceFileId) return;
    let cancelled = false;
    (async () => {
      try {
        const metaRes = await fetch(`/api/files/${encodeURIComponent(sourceFileId)}`);
        const metaJson = await metaRes.json();
        if (!metaRes.ok || !metaJson?.ok) return;
        const fileRes = await fetch(`/api/files/${encodeURIComponent(sourceFileId)}/download`);
        if (!fileRes.ok) return;
        const blob = await fileRes.blob();
        const fileName = metaJson.data?.fileName || "document.pdf";
        const loadedFile = new File([blob], fileName, { type: "application/pdf" });
        if (cancelled) return;
        uploadedSourceIdRef.current = { file: loadedFile, fileId: sourceFileId };
        setStaged([{ uid: `source-${sourceFileId}`, file: loadedFile }]);
      } catch {
        // Ignore failed sourceFileId preload
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!pdfFile) {
      pdfDocRef.current = null;
      return;
    }
    let cancelled = false;
    async function loadPdf() {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      const buf = await pdfFile!.arrayBuffer();
      const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
      if (cancelled) return;
      pdfDocRef.current = doc;
      setPageCount(doc.numPages);
      setTargetPage(
        incomingSignRequest
          ? Math.max(1, Math.min(doc.numPages, incomingSignRequest.page))
          : doc.numPages,
      );
      setPdfDocVersion((v) => v + 1);
    }
    loadPdf().catch(() => toast.error("Failed to preview PDF."));
    return () => {
      cancelled = true;
    };
  }, [pdfFile, incomingSignRequest]);

  useEffect(() => {
    const doc = pdfDocRef.current as {
      getPage: (n: number) => Promise<{
        getViewport: (o: { scale: number }) => { width: number; height: number };
        render: (o: {
          canvasContext: CanvasRenderingContext2D;
          viewport: { width: number; height: number };
          canvas: HTMLCanvasElement;
        }) => { promise: Promise<void>; cancel?: () => void };
      }>;
    } | null;
    if (!doc || !pdfCanvasRef.current || pdfDocVersion === 0) return;

    let cancelled = false;
    doc
      .getPage(targetPage)
      .then(async (page) => {
        if (cancelled) return;
        const vp = page.getViewport({ scale: 1 });
        setPageDimensions({ width: vp.width, height: vp.height });
        const canvas = pdfCanvasRef.current;
        if (!canvas) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.max(1, Math.round(vp.width * dpr));
        canvas.height = Math.max(1, Math.round(vp.height * dpr));
        canvas.style.width = `${vp.width}px`;
        canvas.style.height = `${vp.height}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        if (pdfRenderTaskRef.current?.cancel) {
          try {
            pdfRenderTaskRef.current.cancel();
          } catch {
            // Ignore cancel errors
          }
        }

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const task = page.render({ canvasContext: ctx, viewport: vp, canvas });
        pdfRenderTaskRef.current = task;
        await task.promise;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      if (pdfRenderTaskRef.current?.cancel) {
        try {
          pdfRenderTaskRef.current.cancel();
        } catch {
          // Ignore cancel errors
        }
      }
    };
  }, [targetPage, pdfDocVersion]);

  function getDrawCanvasPoint(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  async function handleCopySignRequestLink() {
    if (!pdfFile) return;
    setSharingLink(true);
    try {
      let fileId =
        uploadedSourceIdRef.current?.file === pdfFile ? uploadedSourceIdRef.current.fileId : null;
      if (!fileId) {
        const formData = new FormData();
        formData.append("files", pdfFile);
        const upRes = await fetch("/api/files", { method: "POST", body: formData });
        const upJson = await upRes.json();
        if (!upRes.ok || !upJson?.ok) {
          throw new Error(upJson?.error?.message || "Failed to upload PDF for signing link.");
        }
        fileId = upJson.data.files[0].id as string;
        uploadedSourceIdRef.current = { file: pdfFile, fileId };
      }

      const payload = {
        page: targetPage,
        x: placement.x,
        y: placement.y,
        width: placement.width,
        height: placement.height,
        label: sigLabel || "Recipient Signature",
      };
      const encoded = btoa(JSON.stringify(payload));
      const url = `${window.location.origin}/tools/sign-pdf?sourceFileId=${encodeURIComponent(fileId)}&signRequest=${encodeURIComponent(encoded)}`;
      setShareUrl(url);
      await navigator.clipboard?.writeText(url).catch(() => undefined);
      toast.success("Signing request link copied! Share it with your signer.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create signing link.");
    } finally {
      setSharingLink(false);
    }
  }

  function handleChangePdf() {
    pdfDocRef.current = null;
    setStaged([]);
    setPageCount(1);
    setTargetPage(1);
    setPdfDocVersion(0);
    setShareUrl(null);
    setIncomingSignRequest(null);
    uploadedSourceIdRef.current = null;
  }

  function clearPad() {
    const c = drawCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    ctx?.clearRect(0, 0, c.width, c.height);
    setSignatureDataUrl(null);
  }

  function adoptDrawnSignature() {
    const c = drawCanvasRef.current;
    if (!c) return;
    setSignatureDataUrl(c.toDataURL("image/png"));
    toast.success("Signature captured. Click on the PDF preview to position it.");
  }

  function adoptTypedSignature() {
    if (!typedName.trim()) {
      toast.error("Enter your name first.");
      return;
    }
    const off = document.createElement("canvas");
    off.width = 480;
    off.height = 150;
    const ctx = off.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, off.width, off.height);
    ctx.fillStyle = "#0f172a";
    ctx.font = "italic 54px Georgia, serif";
    ctx.textBaseline = "middle";
    ctx.fillText(typedName.trim(), 24, 78);
    setSignatureDataUrl(off.toDataURL("image/png"));
    toast.success("Typed signature ready.");
  }

  async function saveReusableSignature() {
    if (!isAuthenticated || !signatureDataUrl) return;
    try {
      const res = await fetch("/api/signatures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: sigLabel || "Saved Signature",
          kind: "DRAWN",
          dataUrl: signatureDataUrl,
          isDefault: savedSignatures.length === 0,
        }),
      });
      const json = await res.json();
      if (json?.ok) {
        setSavedSignatures((prev) => [json.data, ...prev]);
        toast.success("Saved signature to your workspace.");
      }
    } catch {
      toast.error("Could not save signature.");
    }
  }

  async function deleteSavedSignature(id: string) {
    await fetch(`/api/signatures?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    setSavedSignatures((prev) => prev.filter((s) => s.id !== id));
  }

  async function handleSignAndDownload() {
    if (!pdfFile || !signatureDataUrl) {
      toast.error("Upload a PDF and create or select a signature first.");
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("files", pdfFile);
      const upRes = await fetch("/api/files", { method: "POST", body: fd });
      const upJson = await upRes.json();
      if (!upRes.ok || !upJson.ok) throw new Error(upJson?.error?.message ?? "Upload failed.");

      const fileId = upJson.data.files[0].id as string;
      const jobRes = await fetch("/api/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toolSlug: "sign-pdf",
          inputFileIds: [fileId],
          options: {
            overlays: [
              {
                type: "signature",
                page: targetPage,
                x: placement.x,
                y: placement.y,
                width: placement.width,
                height: placement.height,
                imageDataUrl: signatureDataUrl,
                topOrigin: true,
              },
            ],
          },
        }),
      });
      const jobJson = await jobRes.json();
      if (!jobRes.ok || !jobJson.ok) throw new Error(jobJson?.error?.message ?? "Signing failed.");
      setActiveJobId(jobJson.data.jobId);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to sign PDF.");
    } finally {
      setSubmitting(false);
    }
  }

  if (activeJobId) {
    return (
      <div className="flex flex-1 flex-col p-4 sm:p-6">
        <JobProgressPanel
          jobId={activeJobId}
          onReset={() => {
            setActiveJobId(null);
            handleChangePdf();
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col bg-background">
      {/* Legal & Cryptographic Distinction Notice */}
      <div className="flex shrink-0 items-start gap-2.5 border-b border-amber-500/20 bg-amber-500/[0.06] dark:bg-amber-500/10 px-4 py-2.5 sm:px-6 text-xs text-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="leading-relaxed">
          <span className="font-semibold">Electronic vs. Cryptographic Digital Signatures:</span>{" "}
          <span className="text-muted-foreground">
            This studio embeds a visual electronic signature representation onto your PDF page. It is
            distinct from an X.509 PKI certificate-sealed cryptographic digital signature (
            <code className="rounded bg-amber-500/10 px-1 py-0.5 font-mono text-[11px] text-foreground">
              /Sig
            </code>{" "}
            PKCS#7 dictionary). Use{" "}
            <strong className="text-foreground">Validate Structure &amp; Signatures</strong> to inspect
            existing PKCS#7 certificates.
          </span>
        </div>
      </div>

      {!pdfFile ? (
        <div className="flex flex-1 min-h-0 flex-col bg-slate-100/70 dark:bg-slate-950/50 p-4 sm:p-6">
          <FileDropzone
            files={staged}
            onChange={setStaged}
            allowedFormats={["pdf"]}
            maxFileSizeBytes={maxFileSizeBytes}
            maxFilesCount={1}
            fullHeight
          />
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col lg:grid lg:grid-cols-[410px_1fr]">
          {/* Left Panel: Create or Pick Signature */}
          <aside className="flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-border bg-card/90 backdrop-blur-sm overflow-y-auto">
            <div className="p-5 space-y-5">
              {/* Active PDF Card */}
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/70 px-3 py-2.5 shadow-2xs">
                <div className="flex min-w-0 items-center gap-2.5 text-xs">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <FileText className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground" title={pdfFile.name}>
                      {pdfFile.name}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {pageCount} {pageCount === 1 ? "page" : "pages"}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleChangePdf}
                  className="h-7 shrink-0 gap-1.5 rounded-lg px-2.5 text-xs"
                >
                  <RefreshCw className="h-3 w-3" />
                  Change
                </Button>
              </div>

              {/* Step 1: Signature Creation */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                      1
                    </span>
                    <h3 className="text-sm font-semibold tracking-tight">
                      Create or Select Signature
                    </h3>
                  </div>
                  {signatureDataUrl && (
                    <Badge variant="success" className="gap-1 px-2 py-0 text-[10px]">
                      <CheckCircle2 className="h-3 w-3" />
                      Ready
                    </Badge>
                  )}
                </div>

                <Tabs defaultValue="draw">
                  <TabsList className="grid w-full grid-cols-3 rounded-xl bg-secondary/70 p-1">
                    <TabsTrigger value="draw" className="gap-1.5 rounded-lg text-xs">
                      <PenLine className="h-3.5 w-3.5" />
                      Draw
                    </TabsTrigger>
                    <TabsTrigger value="type" className="gap-1.5 rounded-lg text-xs">
                      <Type className="h-3.5 w-3.5" />
                      Type
                    </TabsTrigger>
                    <TabsTrigger value="upload" className="gap-1.5 rounded-lg text-xs">
                      <Upload className="h-3.5 w-3.5" />
                      Upload
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="draw" className="mt-3 space-y-2.5">
                    <div className="relative overflow-hidden rounded-xl border border-border bg-white shadow-inner">
                      <div className="pointer-events-none absolute inset-x-5 bottom-7 border-b border-dashed border-slate-200" />
                      <span className="pointer-events-none absolute bottom-2 left-5 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Sign above line
                      </span>
                      <canvas
                        ref={drawCanvasRef}
                        width={340}
                        height={130}
                        onPointerDown={(e) => {
                          e.currentTarget.setPointerCapture(e.pointerId);
                          isDrawingRef.current = true;
                          const { x, y } = getDrawCanvasPoint(e);
                          const ctx = e.currentTarget.getContext("2d");
                          if (ctx) {
                            ctx.strokeStyle = "#0f172a";
                            ctx.lineWidth = 2.6;
                            ctx.lineCap = "round";
                            ctx.lineJoin = "round";
                            ctx.beginPath();
                            ctx.moveTo(x, y);
                          }
                        }}
                        onPointerMove={(e) => {
                          if (!isDrawingRef.current) return;
                          const { x, y } = getDrawCanvasPoint(e);
                          const ctx = e.currentTarget.getContext("2d");
                          if (ctx) {
                            ctx.lineTo(x, y);
                            ctx.stroke();
                          }
                        }}
                        onPointerUp={(e) => {
                          isDrawingRef.current = false;
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                        }}
                        onPointerCancel={(e) => {
                          isDrawingRef.current = false;
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                        }}
                        className="relative z-10 w-full touch-none cursor-crosshair bg-transparent"
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={clearPad}
                        className="rounded-lg"
                      >
                        <Eraser className="h-3.5 w-3.5" />
                        Clear
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={adoptDrawnSignature}
                        className="flex-1 rounded-lg"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Use Drawn Signature
                      </Button>
                    </div>
                  </TabsContent>

                  <TabsContent value="type" className="mt-3 space-y-2.5">
                    <Input
                      value={typedName}
                      onChange={(e) => setTypedName(e.target.value)}
                      placeholder="Type your full name..."
                      className="rounded-lg"
                    />
                    <div className="flex min-h-[68px] items-center justify-center rounded-xl border border-border bg-white px-4 py-3 text-center shadow-inner">
                      <span
                        className={cn(
                          "text-2xl italic text-slate-900",
                          !typedName.trim() && "text-sm not-italic text-slate-400",
                        )}
                        style={{ fontFamily: "Georgia, serif" }}
                      >
                        {typedName.trim() || "Signature preview"}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={adoptTypedSignature}
                      className="w-full rounded-lg"
                    >
                      <Check className="h-3.5 w-3.5" />
                      Generate Calligraphic Signature
                    </Button>
                  </TabsContent>

                  <TabsContent value="upload" className="mt-3 space-y-3">
                    <Label className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-background/50 p-6 text-xs text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/[0.03] cursor-pointer">
                      <div className="mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                        <Upload className="h-4 w-4" />
                      </div>
                      <span className="font-medium text-foreground">
                        Select transparent PNG or JPG signature
                      </span>
                      <span className="mt-0.5 text-[11px] text-muted-foreground">
                        Click to browse local image
                      </span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === "string") {
                              setSignatureDataUrl(reader.result);
                            }
                          };
                          reader.readAsDataURL(f);
                        }}
                      />
                    </Label>
                  </TabsContent>
                </Tabs>

                {/* Active Signature Preview */}
                {signatureDataUrl && (
                  <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-emerald-700 dark:text-emerald-400">
                        Active Signature Preview
                      </span>
                      <button
                        type="button"
                        onClick={() => setSignatureDataUrl(null)}
                        className="text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="checkerboard-bg flex h-14 items-center justify-center rounded-lg border border-border/60 bg-white/80 p-1.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={signatureDataUrl}
                        alt="Active signature preview"
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Reusable Signatures (Authenticated AngkorGate Users Only) */}
              <div className="border-t border-border/80 pt-4 space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Reusable Signatures
                </p>
                {isAuthenticated ? (
                  <>
                    {signatureDataUrl && (
                      <div className="flex gap-2">
                        <Input
                          value={sigLabel}
                          onChange={(e) => setSigLabel(e.target.value)}
                          className="h-8 rounded-lg text-xs"
                          placeholder="Signature label"
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={saveReusableSignature}
                          className="rounded-lg"
                        >
                          <BookmarkPlus className="h-3.5 w-3.5" />
                          Save
                        </Button>
                      </div>
                    )}
                    {savedSignatures.length > 0 && (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                        {savedSignatures.map((sig) => (
                          <div
                            key={sig.id}
                            className="group flex items-center justify-between rounded-lg border border-border/80 bg-background/60 px-2.5 py-1.5 text-xs transition-colors hover:border-border hover:bg-secondary/60"
                          >
                            <button
                              type="button"
                              onClick={() => sig.dataUrl && setSignatureDataUrl(sig.dataUrl)}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left font-medium hover:text-primary cursor-pointer"
                            >
                              {sig.dataUrl && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={sig.dataUrl}
                                  alt={sig.label}
                                  className="h-5 w-10 shrink-0 rounded bg-white object-contain p-0.5 border border-border/50"
                                />
                              )}
                              <span className="truncate">{sig.label}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteSavedSignature(sig.id)}
                              className="rounded p-1 text-muted-foreground opacity-70 transition-colors hover:bg-destructive/10 hover:text-destructive hover:opacity-100 cursor-pointer"
                              title="Delete saved signature"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="rounded-xl border border-border/70 bg-background/50 p-3 text-xs text-muted-foreground">
                    Sign in with{" "}
                    <a
                      href="/api/auth/login?redirect=/tools/sign-pdf"
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      AngkorGate
                    </a>{" "}
                    to save reusable signatures across future documents.
                  </p>
                )}
              </div>

              {/* Placement & Dimensions */}
              <div className="border-t border-border/80 pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                      2
                    </span>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Page &amp; Size
                    </h4>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    x:{placement.x} y:{placement.y}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <Label className="text-xs">Page (1-{pageCount})</Label>
                    <Input
                      type="number"
                      min={1}
                      max={pageCount}
                      value={targetPage}
                      onChange={(e) =>
                        setTargetPage(Math.max(1, Math.min(pageCount, Number(e.target.value) || 1)))
                      }
                      className="mt-1 h-8 rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <Label className="text-xs">Width (pt)</Label>
                    <Input
                      type="number"
                      min={60}
                      max={400}
                      value={placement.width}
                      onChange={(e) => {
                        const w = Math.max(60, Math.min(400, Number(e.target.value) || 170));
                        setPlacement((p) => ({ ...p, width: w, height: Math.round(w * 0.38) }));
                      }}
                      className="mt-1 h-8 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="border-t border-border/80 bg-card/95 p-5 space-y-2.5">
              <Button
                type="button"
                size="lg"
                className="w-full shadow-sm hover:shadow-md transition-all"
                disabled={!signatureDataUrl || submitting}
                onClick={handleSignAndDownload}
              >
                <FileSignature className="h-4 w-4" />
                {submitting ? "Applying Signature..." : "Apply Signature & Export PDF"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full rounded-lg gap-1.5 text-xs"
                disabled={sharingLink}
                onClick={handleCopySignRequestLink}
              >
                <Link2 className="h-3.5 w-3.5" />
                {sharingLink ? "Creating Sign Link..." : "Share Sign Link (Request Signature)"}
              </Button>
              {shareUrl && (
                <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background/80 px-2.5 py-1.5 text-[11px]">
                  <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                    {shareUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(shareUrl).catch(() => undefined);
                      toast.success("Link copied!");
                    }}
                    className="shrink-0 text-primary hover:underline cursor-pointer inline-flex items-center gap-1"
                  >
                    <Copy className="h-3 w-3" />
                    Copy
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* Right Panel: Click-to-Position PDF Page Preview */}
          <div className="flex flex-1 flex-col items-center overflow-auto bg-slate-100/90 dark:bg-slate-950/85 p-6 sm:p-8">
            {incomingSignRequest && (
              <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                <FileSignature className="h-3.5 w-3.5" />
                Signing Request{incomingSignRequest.label ? ` (${incomingSignRequest.label})` : ""}: Create your signature on the left, then click Apply Signature.
              </div>
            )}
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-border/80 bg-card/90 px-3.5 py-1.5 text-xs text-muted-foreground shadow-2xs backdrop-blur-md">
              <MousePointerClick className="h-3.5 w-3.5 text-primary" />
              <span>
                Click anywhere on <strong className="text-foreground">Page {targetPage}</strong> to
                reposition your signature
              </span>
            </div>
            <div
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const scaleX = rect.width > 0 ? pageDimensions.width / rect.width : 1;
                const scaleY = rect.height > 0 ? pageDimensions.height / rect.height : 1;
                const x = Math.max(
                  0,
                  Math.min(
                    pageDimensions.width - placement.width,
                    Math.round((e.clientX - rect.left) * scaleX - placement.width / 2),
                  ),
                );
                const y = Math.max(
                  0,
                  Math.min(
                    pageDimensions.height - placement.height,
                    Math.round((e.clientY - rect.top) * scaleY - placement.height / 2),
                  ),
                );
                setPlacement((p) => ({ ...p, x, y }));
              }}
              style={{ width: pageDimensions.width, height: pageDimensions.height }}
              className="relative cursor-pointer rounded-sm bg-white shadow-[0_12px_40px_-12px_rgba(15,23,42,0.25)] ring-1 ring-black/5 dark:shadow-[0_12px_40px_-12px_rgba(0,0,0,0.65)] dark:ring-white/10"
            >
              <canvas ref={pdfCanvasRef} className="block rounded-sm" />
              {signatureDataUrl ? (
                <div
                  style={{
                    left: placement.x,
                    top: placement.y,
                    width: placement.width,
                    height: placement.height,
                  }}
                  className="pointer-events-none absolute rounded-md border-2 border-dashed border-primary bg-primary/5 p-1 shadow-xs transition-all duration-150"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={signatureDataUrl}
                    alt="Signature placement"
                    className="h-full w-full object-contain"
                  />
                </div>
              ) : incomingSignRequest ? (
                <div
                  style={{
                    left: placement.x,
                    top: placement.y,
                    width: placement.width,
                    height: placement.height,
                  }}
                  className="pointer-events-none absolute flex items-center justify-center rounded-md border-2 border-dashed border-amber-500 bg-amber-500/10 text-xs font-semibold text-amber-700"
                >
                  Sign Here
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
