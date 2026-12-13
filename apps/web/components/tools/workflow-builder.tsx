"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  Trash2,
  Workflow,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { TOOL_REGISTRY, getToolBySlug, type ToolDefinition } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Progress, Switch } from "@/components/ui/primitives";
import { DynamicToolIcon } from "@/components/ui/tool-icon";
import { FileDropzone, type StagedLocalFile } from "@/components/tools/file-dropzone";
import { getCategoryStyle } from "@/components/tools/tool-card";
import { cn, formatBytes } from "@/lib/utils";

interface WorkflowStep {
  uid: string;
  toolSlug: string;
  options: Record<string, unknown>;
}

interface SavedWorkflow {
  id: string;
  name: string;
  steps: Array<{ toolSlug: string; options: Record<string, unknown> }>;
  createdAt: string;
}

interface StepRunState {
  status: "pending" | "running" | "completed" | "failed";
  progress: number;
  stage: string | null;
  error: string | null;
  outputFile?: {
    id: string;
    name: string;
    extension: string;
    sizeBytes: number;
    downloadUrl: string;
    previewUrl: string;
  };
}

const STORAGE_KEY = "ekasaar-custom-workflows-v1";

function buildDefaultOptions(tool: ToolDefinition): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const field of tool.optionsSchema) {
    if (field.defaultValue !== undefined) {
      defaults[field.name] = field.defaultValue;
    }
  }
  return defaults;
}

function makeStep(
  toolSlug: string,
  overrides?: Record<string, unknown>,
  uid?: string,
): WorkflowStep {
  const tool = getToolBySlug(toolSlug);
  return {
    uid: uid ?? `step-${toolSlug}-${Math.random().toString(36).slice(2, 8)}`,
    toolSlug,
    options: {
      ...(tool ? buildDefaultOptions(tool) : {}),
      ...(overrides ?? {}),
    },
  };
}

const BUILTIN_PRESETS: Array<{
  id: string;
  name: string;
  description: string;
  steps: Array<{ toolSlug: string; options?: Record<string, unknown> }>;
}> = [
  {
    id: "client-pdf-prep",
    name: "Client PDF Prep",
    description: "Merge → Page Numbers → Watermark → Compress",
    steps: [
      { toolSlug: "merge-pdf" },
      { toolSlug: "page-numbers-pdf" },
      { toolSlug: "watermark-pdf", options: { text: "CLIENT COPY" } },
      { toolSlug: "compress-pdf" },
    ],
  },
  {
    id: "clean-protect-pdf",
    name: "Clean & Protect PDF",
    description: "Strip Metadata → Compress → Password Protect",
    steps: [
      { toolSlug: "strip-pdf-metadata" },
      { toolSlug: "compress-pdf" },
      { toolSlug: "protect-pdf" },
    ],
  },
  {
    id: "scan-to-searchable-pdf",
    name: "Scan to Searchable PDF",
    description: "Images to PDF → OCR → Compress",
    steps: [
      { toolSlug: "images-to-pdf" },
      { toolSlug: "ocr-pdf" },
      { toolSlug: "compress-pdf" },
    ],
  },
  {
    id: "web-image-optimizer",
    name: "Web Image Optimizer",
    description: "Resize → Convert to WebP → Compress",
    steps: [
      { toolSlug: "resize-image" },
      { toolSlug: "convert-image", options: { format: "webp" } },
      { toolSlug: "compress-image" },
    ],
  },
];

export function WorkflowBuilder() {
  const automatableTools = useMemo(
    () => TOOL_REGISTRY.filter((t) => !t.customWorkspace),
    [],
  );

  const [steps, setSteps] = useState<WorkflowStep[]>(() =>
    BUILTIN_PRESETS[0]!.steps.map((s, index) =>
      makeStep(s.toolSlug, s.options, `step-${BUILTIN_PRESETS[0]!.id}-${index}-${s.toolSlug}`),
    ),
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(BUILTIN_PRESETS[0]!.id);
  const [expandedStepUid, setExpandedStepUid] = useState<string | null>(null);
  const [toolToAdd, setToolToAdd] = useState<string>("compress-pdf");

  const [savedWorkflows, setSavedWorkflows] = useState<SavedWorkflow[]>([]);
  const [saveName, setSaveName] = useState("");

  const [staged, setStaged] = useState<StagedLocalFile[]>([]);
  const [running, setRunning] = useState(false);
  const [stepStates, setStepStates] = useState<Record<string, StepRunState>>({});
  const [finalOutput, setFinalOutput] = useState<StepRunState["outputFile"] | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedWorkflow[];
          if (Array.isArray(parsed)) setSavedWorkflows(parsed);
        }
      } catch {
        // Ignore malformed storage
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function persistSavedWorkflows(next: SavedWorkflow[]) {
    setSavedWorkflows(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }

  function applyPreset(presetId: string) {
    const preset = BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActivePresetId(preset.id);
    setSteps(preset.steps.map((s) => makeStep(s.toolSlug, s.options)));
    setStepStates({});
    setFinalOutput(null);
    setStaged([]);
  }

  function applySavedWorkflow(wf: SavedWorkflow) {
    setActivePresetId(null);
    setSteps(wf.steps.map((s) => makeStep(s.toolSlug, s.options)));
    setStepStates({});
    setFinalOutput(null);
    setStaged([]);
    toast.success(`Loaded workflow "${wf.name}".`);
  }

  function handleSaveWorkflow() {
    const trimmed = saveName.trim();
    if (!trimmed) {
      toast.error("Enter a name for your custom workflow.");
      return;
    }
    if (steps.length === 0) {
      toast.error("Add at least one step before saving.");
      return;
    }
    const entry: SavedWorkflow = {
      id: `wf-${Date.now()}`,
      name: trimmed,
      steps: steps.map((s) => ({ toolSlug: s.toolSlug, options: s.options })),
      createdAt: new Date().toISOString(),
    };
    persistSavedWorkflows([entry, ...savedWorkflows]);
    setSaveName("");
    toast.success(`Saved workflow "${trimmed}".`);
  }

  function handleAddStep() {
    if (!toolToAdd) return;
    setActivePresetId(null);
    const created = makeStep(toolToAdd);
    setSteps((prev) => [...prev, created]);
    setStepStates({});
    setFinalOutput(null);
  }

  function handleMoveStep(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setActivePresetId(null);
    setSteps((prev) => {
      const copy = [...prev];
      const [picked] = copy.splice(index, 1);
      if (picked) copy.splice(target, 0, picked);
      return copy;
    });
  }

  function handleRemoveStep(uid: string) {
    setActivePresetId(null);
    setSteps((prev) => prev.filter((s) => s.uid !== uid));
  }

  function updateStepOption(uid: string, key: string, value: unknown) {
    setSteps((prev) =>
      prev.map((s) => (s.uid === uid ? { ...s, options: { ...s.options, [key]: value } } : s)),
    );
  }

  const firstTool = steps[0] ? getToolBySlug(steps[0].toolSlug) : undefined;
  const lastTool = steps[steps.length - 1]
    ? getToolBySlug(steps[steps.length - 1]!.toolSlug)
    : undefined;
  const allowedInputFormats = firstTool?.inputFormats ?? ["pdf", "png", "jpg", "jpeg", "webp"];
  const maxFilesCount = firstTool?.maxFilesCount ?? 10;
  const maxFileSizeBytes = firstTool?.maxFileSizeBytes ?? 25 * 1024 * 1024;
  const completedCount = steps.filter((s) => stepStates[s.uid]?.status === "completed").length;
  const quickAddSlugs = ["compress-pdf", "watermark-pdf", "ocr-pdf", "protect-pdf"] as const;

  async function pollJobUntilDone(jobId: string, stepUid: string) {
    while (true) {
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      const json = await res.json();
      if (!res.ok || !json?.ok || !json?.data) {
        throw new Error(json?.error?.message ?? "Failed to read job status.");
      }
      const data = json.data as {
        status: string;
        progress: number;
        stage: string | null;
        errorMessage: string | null;
        outputFile: StepRunState["outputFile"] | null;
      };

      setStepStates((prev) => ({
        ...prev,
        [stepUid]: {
          status:
            data.status === "COMPLETED"
              ? "completed"
              : ["FAILED", "CANCELLED", "EXPIRED"].includes(data.status)
                ? "failed"
                : "running",
          progress: data.progress ?? 0,
          stage: data.stage,
          error: data.errorMessage,
          outputFile: data.outputFile ?? undefined,
        },
      }));

      if (data.status === "COMPLETED") {
        if (!data.outputFile) {
          throw new Error("Step completed without an output file.");
        }
        return data.outputFile;
      }
      if (["FAILED", "CANCELLED", "EXPIRED"].includes(data.status)) {
        throw new Error(data.errorMessage ?? `Step ${data.status.toLowerCase()}.`);
      }

      await new Promise((r) => setTimeout(r, 750));
    }
  }

  async function handleRunWorkflow() {
    if (steps.length === 0) {
      toast.error("Add at least one step to your workflow.");
      return;
    }
    if (staged.length === 0) {
      toast.error("Please add at least one input file.");
      return;
    }

    setRunning(true);
    setFinalOutput(null);
    const initialStates: Record<string, StepRunState> = {};
    for (const s of steps) {
      initialStates[s.uid] = {
        status: "pending",
        progress: 0,
        stage: "Waiting...",
        error: null,
      };
    }
    setStepStates(initialStates);

    try {
      const fd = new FormData();
      for (const item of staged) {
        fd.append("files", item.file);
      }
      const uploadRes = await fetch("/api/files", { method: "POST", body: fd });
      const uploadJson = await uploadRes.json();
      if (!uploadRes.ok || !uploadJson?.ok) {
        throw new Error(uploadJson?.error?.message ?? "Initial file upload failed.");
      }
      let currentFileIds = (uploadJson.data.files as Array<{ id: string }>).map((f) => f.id);
      let lastOutput: StepRunState["outputFile"] | null = null;

      for (const step of steps) {
        setStepStates((prev) => ({
          ...prev,
          [step.uid]: {
            status: "running",
            progress: 10,
            stage: "Queuing step...",
            error: null,
          },
        }));

        const jobRes = await fetch("/api/jobs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolSlug: step.toolSlug,
            inputFileIds: currentFileIds,
            options: step.options,
          }),
        });
        const jobJson = await jobRes.json();
        if (!jobRes.ok || !jobJson?.ok) {
          const msg = jobJson?.error?.message ?? "Failed to queue workflow step.";
          setStepStates((prev) => ({
            ...prev,
            [step.uid]: { status: "failed", progress: 0, stage: null, error: msg },
          }));
          throw new Error(msg);
        }

        const outFile = await pollJobUntilDone(jobJson.data.jobId, step.uid);
        lastOutput = outFile;
        currentFileIds = [outFile.id];
      }

      setFinalOutput(lastOutput);
      toast.success("Workflow completed!");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Workflow execution failed.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="relative overflow-hidden rounded-3xl border border-border/80 bg-gradient-to-br from-card via-card to-primary/5 p-6 shadow-xs sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-primary/10 px-3 py-1 text-[11px] font-semibold text-primary">
              <Layers className="h-3.5 w-3.5" />
              Automated Multi-Step Pipelines
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Visual Workflow Builder
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Chain multiple PDF, OCR, conversion, and image tools into a single one-click
              pipeline. Output from each step flows automatically into the next.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-center">
            {firstTool && lastTool && (
              <Badge
                variant="secondary"
                className="h-9 gap-1.5 rounded-xl px-3 text-xs font-medium"
              >
                <Workflow className="h-3.5 w-3.5 text-primary" />
                <span className="uppercase">{firstTool.inputFormats[0] ?? "file"}</span>
                <ArrowRight className="h-3 w-3 text-muted-foreground" />
                <span className="uppercase">{lastTool.outputFormats[0] ?? "file"}</span>
              </Badge>
            )}
            <Button variant="outline" asChild className="h-9 rounded-xl">
              <Link href="/tools">Browse Single Tools</Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Built-in Presets & Saved Workflows */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Built-in Presets
          </p>
          <span className="text-xs text-muted-foreground">
            Click a preset to load its steps
          </span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {BUILTIN_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={running}
                onClick={() => applyPreset(preset.id)}
                className={cn(
                  "group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all cursor-pointer",
                  active
                    ? "border-primary bg-primary/8 ring-2 ring-primary/20 shadow-sm"
                    : "border-border/80 bg-card/80 hover:border-primary/40 hover:bg-card",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-foreground">{preset.name}</span>
                  <Badge
                    variant={active ? "default" : "secondary"}
                    className="shrink-0 rounded-full text-[10px]"
                  >
                    {active && <Check className="mr-1 h-2.5 w-2.5" />}
                    {preset.steps.length} steps
                  </Badge>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>

        {savedWorkflows.length > 0 && (
          <div className="space-y-2 pt-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Your Saved Workflows
            </p>
            <div className="flex flex-wrap gap-2">
              {savedWorkflows.map((wf) => (
                <div
                  key={wf.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-xs shadow-2xs"
                >
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => applySavedWorkflow(wf)}
                    className="font-medium text-foreground hover:text-primary cursor-pointer"
                  >
                    {wf.name}{" "}
                    <span className="text-muted-foreground">({wf.steps.length})</span>
                  </button>
                  <button
                    type="button"
                    disabled={running}
                    aria-label={`Delete ${wf.name}`}
                    onClick={() =>
                      persistSavedWorkflows(savedWorkflows.filter((item) => item.id !== wf.id))
                    }
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Main 2-Column Builder + Runner */}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_400px]">
        {/* Left: Connected Pipeline Canvas */}
        <Card className="min-w-0 overflow-hidden rounded-3xl border-border/80 bg-card/90 p-5 shadow-xs sm:p-6 space-y-5">
          <div className="flex flex-col gap-3 border-b border-border/60 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold">Pipeline Canvas</h2>
                <Badge variant="secondary" className="rounded-full text-[11px]">
                  {steps.length} {steps.length === 1 ? "step" : "steps"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Each step receives the output of the step above it.
              </p>
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <Input
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Save workflow as..."
                className="h-8 min-w-0 flex-1 rounded-xl text-xs sm:w-44 sm:flex-none"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={running}
                onClick={handleSaveWorkflow}
                className="h-8 shrink-0 gap-1.5 rounded-xl text-xs"
              >
                <Bookmark className="h-3.5 w-3.5" />
                Save
              </Button>
            </div>
          </div>

          {/* Connected Step Nodes */}
          <div className="space-y-0">
            {steps.map((step, index) => {
              const tool = getToolBySlug(step.toolSlug);
              if (!tool) return null;
              const cat = getCategoryStyle(tool.categorySlug);
              const runState = stepStates[step.uid];
              const isExpanded = expandedStepUid === step.uid;
              const isLast = index === steps.length - 1;

              return (
                <React.Fragment key={step.uid}>
                  <div
                    className={cn(
                      "rounded-2xl border bg-background/80 p-3.5 transition-all sm:p-4",
                      runState?.status === "running"
                        ? "border-primary ring-2 ring-primary/20 shadow-sm"
                        : runState?.status === "completed"
                          ? "border-emerald-500/40 bg-emerald-500/5"
                          : runState?.status === "failed"
                            ? "border-destructive/50 bg-destructive/5"
                            : "border-border/80 hover:border-border",
                    )}
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span
                          className={cn(
                            "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                            runState?.status === "completed"
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : runState?.status === "running"
                                ? "bg-primary/15 text-primary"
                                : runState?.status === "failed"
                                  ? "bg-destructive/15 text-destructive"
                                  : "bg-secondary text-secondary-foreground",
                          )}
                        >
                          {runState?.status === "running" ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : runState?.status === "completed" ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            index + 1
                          )}
                        </span>
                        <div
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl",
                            cat.iconBg,
                          )}
                        >
                          <DynamicToolIcon name={tool.icon} className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {tool.name}
                            </p>
                            <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                              {tool.inputFormats[0]} → {tool.outputFormats[0]}
                            </span>
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {tool.shortDescription}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center justify-end gap-1">
                        {runState?.status === "running" && (
                          <Badge variant="outline" className="gap-1 rounded-full text-[11px]">
                            <Loader2 className="h-3 w-3 animate-spin text-primary" />
                            {runState.progress}%
                          </Badge>
                        )}
                        {runState?.status === "completed" && (
                          <Badge variant="success" className="gap-1 rounded-full text-[11px]">
                            <CheckCircle2 className="h-3 w-3" />
                            Done
                          </Badge>
                        )}
                        {runState?.status === "failed" && (
                          <Badge variant="destructive" className="gap-1 rounded-full text-[11px]">
                            <XCircle className="h-3 w-3" />
                            Failed
                          </Badge>
                        )}

                        {tool.optionsSchema.length > 0 && (
                          <Button
                            type="button"
                            variant={isExpanded ? "secondary" : "ghost"}
                            size="sm"
                            disabled={running}
                            onClick={() => setExpandedStepUid(isExpanded ? null : step.uid)}
                            className="h-7 gap-1 rounded-lg px-2 text-xs"
                          >
                            <Settings2 className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Options</span>
                            {isExpanded ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={running || index === 0}
                          onClick={() => handleMoveStep(index, -1)}
                          title="Move up"
                          className="h-7 w-7 rounded-lg"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={running || index === steps.length - 1}
                          onClick={() => handleMoveStep(index, 1)}
                          title="Move down"
                          className="h-7 w-7 rounded-lg"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          disabled={running || steps.length <= 1}
                          onClick={() => handleRemoveStep(step.uid)}
                          title="Remove step"
                          className="h-7 w-7 rounded-lg text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {runState?.status === "running" && (
                      <div className="mt-3 space-y-1">
                        <Progress value={Math.max(8, runState.progress)} className="h-1.5" />
                        <p className="text-[11px] text-muted-foreground">
                          {runState.stage ?? "Processing..."}
                        </p>
                      </div>
                    )}
                    {runState?.status === "completed" && runState.outputFile && (
                      <p className="mt-2.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                        Output: <strong>{runState.outputFile.name}</strong> (
                        {formatBytes(runState.outputFile.sizeBytes)})
                      </p>
                    )}
                    {runState?.status === "failed" && runState.error && (
                      <p className="mt-2.5 text-[11px] text-destructive">{runState.error}</p>
                    )}

                    {isExpanded && tool.optionsSchema.length > 0 && (
                      <div className="mt-3 grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-2">
                        {tool.optionsSchema.map((field) => {
                          const val = step.options[field.name];
                          return (
                            <div key={field.name} className="space-y-1">
                              <Label className="text-[11px] font-medium">{field.label}</Label>
                              {field.type === "boolean" ? (
                                <div className="pt-1">
                                  <Switch
                                    checked={Boolean(val)}
                                    onCheckedChange={(checked) =>
                                      updateStepOption(step.uid, field.name, checked)
                                    }
                                  />
                                </div>
                              ) : field.type === "select" ? (
                                <select
                                  value={String(val ?? "")}
                                  onChange={(e) =>
                                    updateStepOption(step.uid, field.name, e.target.value)
                                  }
                                  className="flex h-8 w-full rounded-lg border border-input bg-card px-2.5 text-xs"
                                >
                                  {field.options?.map((opt) => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              ) : field.type === "number" ? (
                                <Input
                                  type="number"
                                  min={field.min}
                                  max={field.max}
                                  step={field.step ?? 1}
                                  value={String(val ?? 0)}
                                  onChange={(e) =>
                                    updateStepOption(step.uid, field.name, Number(e.target.value))
                                  }
                                  className="h-8 text-xs"
                                />
                              ) : (
                                <Input
                                  value={String(val ?? "")}
                                  placeholder={field.placeholder}
                                  onChange={(e) =>
                                    updateStepOption(step.uid, field.name, e.target.value)
                                  }
                                  className="h-8 text-xs"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {!isLast && (
                    <div className="flex items-center pl-7 py-1">
                      <div className="flex h-5 items-center gap-2 border-l-2 border-dashed border-border/80 pl-3 text-[10px] font-medium text-muted-foreground">
                        <ArrowDown className="h-3 w-3 text-primary/70" />
                        <span>passes output to step {index + 2}</span>
                      </div>
                    </div>
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Add Step Bar */}
          <div className="space-y-3 border-t border-border/60 pt-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                value={toolToAdd}
                disabled={running}
                onChange={(e) => setToolToAdd(e.target.value)}
                className="flex h-9 w-full min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-xs"
              >
                {automatableTools.map((t) => (
                  <option key={t.slug} value={t.slug}>
                    {t.name} ({t.inputFormats.join(", ")} → {t.outputFormats.join(", ")})
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={running}
                onClick={handleAddStep}
                className="h-9 shrink-0 gap-1.5 rounded-xl text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Step
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted-foreground">Quick add:</span>
              {quickAddSlugs.map((slug) => {
                const t = getToolBySlug(slug);
                if (!t) return null;
                return (
                  <button
                    key={slug}
                    type="button"
                    disabled={running}
                    onClick={() => {
                      setActivePresetId(null);
                      setSteps((prev) => [...prev, makeStep(slug)]);
                      setStepStates({});
                      setFinalOutput(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background/80 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="h-2.5 w-2.5" />
                    {t.name}
                  </button>
                );
              })}
            </div>
          </div>
        </Card>

        {/* Right: Sticky Input Files & Run Controls */}
        <div className="min-w-0 space-y-5 lg:sticky lg:top-24">
          <Card className="rounded-3xl border-border/80 bg-card/90 p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">Input &amp; Run</h2>
              {firstTool && (
                <Badge variant="outline" className="rounded-full text-[10px]">
                  Starts with {firstTool.name}
                </Badge>
              )}
            </div>

            <FileDropzone
              files={staged}
              onChange={setStaged}
              allowedFormats={allowedInputFormats}
              maxFileSizeBytes={maxFileSizeBytes}
              maxFilesCount={maxFilesCount}
              disabled={running}
              compact
            />

            {(running || completedCount > 0) && steps.length > 0 && (
              <div className="space-y-1.5 rounded-2xl border border-border/70 bg-background/60 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-foreground">Pipeline progress</span>
                  <span className="text-muted-foreground">
                    {completedCount}/{steps.length} steps
                  </span>
                </div>
                <Progress
                  value={Math.round((completedCount / steps.length) * 100)}
                  className="h-1.5"
                />
              </div>
            )}

            <Button
              type="button"
              size="lg"
              disabled={running || staged.length === 0 || steps.length === 0}
              onClick={handleRunWorkflow}
              className="h-12 w-full rounded-2xl text-sm font-semibold shadow-md"
            >
              {running ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Running Pipeline ({completedCount}/{steps.length})...
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  Run Workflow ({steps.length} {steps.length === 1 ? "step" : "steps"})
                </>
              )}
            </Button>
          </Card>

          {finalOutput && (
            <Card className="overflow-hidden rounded-3xl border-emerald-500/30 bg-card shadow-md animate-fade-in">
              <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500" />
              <div className="p-5 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-foreground">Workflow Complete!</h3>
                    <p className="truncate text-xs text-muted-foreground" title={finalOutput.name}>
                      {finalOutput.name} &bull; {formatBytes(finalOutput.sizeBytes)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" asChild className="h-9 flex-1 rounded-xl">
                    <a href={finalOutput.downloadUrl} download={finalOutput.name}>
                      <Download className="h-4 w-4" />
                      Download
                    </a>
                  </Button>
                  <Button variant="outline" size="sm" asChild className="h-9 rounded-xl">
                    <a href={finalOutput.previewUrl} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-4 w-4" />
                      Preview
                    </a>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setFinalOutput(null);
                      setStepStates({});
                      setStaged([]);
                    }}
                    title="Reset run"
                    className="h-9 rounded-xl"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                </div>

                <div className="border-t border-border/60 pt-3">
                  <Link
                    href={`/tools/compress-pdf?sourceFileId=${encodeURIComponent(finalOutput.id)}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    Continue with another tool
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
