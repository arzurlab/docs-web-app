"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowDownToLine,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  FolderPlus,
  Folder as FolderIcon,
  History,
  KeyRound,
  LayoutDashboard,
  Pencil,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { TOOL_REGISTRY } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Progress, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { ToolCard } from "@/components/tools/tool-card";
import {
  FilePreviewDrawer,
  type PreviewableFile,
} from "@/components/dashboard/file-preview-drawer";
import { formatBytes } from "@/lib/utils";

interface WorkspaceFileItem {
  id: string;
  name: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  kind: string;
  folderId: string | null;
  isTemporary?: boolean;
  expiresAt?: string | null;
  createdAt: string;
  downloadUrl: string;
  previewUrl: string;
}

function formatExpirationLabel(expiresAt: string | null | undefined, nowMs: number): {
  label: string;
  isExpiringSoon: boolean;
} | null {
  if (!expiresAt) return null;
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  if (Number.isNaN(diffMs)) return null;
  if (diffMs <= 0) return { label: "Expired", isExpiringSoon: true };
  const totalMinutes = Math.ceil(diffMs / 60_000);
  if (totalMinutes < 60) {
    return { label: `Expires in ${totalMinutes}m`, isExpiringSoon: totalMinutes <= 15 };
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return {
    label: mins > 0 ? `Expires in ${hours}h ${mins}m` : `Expires in ${hours}h`,
    isExpiringSoon: false,
  };
}

interface WorkspaceFolderItem {
  id: string;
  name: string;
  color: string | null;
  parentId: string | null;
  filesCount: number;
}

interface WorkspaceJobItem {
  id: string;
  toolSlug: string;
  status: string;
  progress: number;
  durationMs: number | null;
  errorMessage: string | null;
  createdAt: string;
  outputFile: {
    id: string;
    name: string;
    sizeBytes: number;
    downloadUrl: string;
  } | null;
}

export function UserDashboardClient({
  initialProfile,
  angkorGateAccountUrl,
  initialTransferableCount,
}: {
  initialProfile: {
    id: string;
    angkorGateSubject: string;
    email: string | null;
    displayName: string | null;
    applicationRole: string;
    idpRoles: string[];
    storageQuotaBytes: number;
    dailyJobQuota: number;
  };
  angkorGateAccountUrl: string;
  initialTransferableCount: number;
}) {
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab") ?? "overview";

  const [manualTab, setManualTab] = useState<string | null>(null);
  const [prevRequestedTab, setPrevRequestedTab] = useState(requestedTab);
  if (requestedTab !== prevRequestedTab) {
    setPrevRequestedTab(requestedTab);
    setManualTab(null);
  }
  const activeTab = manualTab ?? requestedTab;
  const setActiveTab = (next: string) => setManualTab(next);
  const [transferableCount, setTransferableCount] = useState(initialTransferableCount);
  const [transferring, setTransferring] = useState(false);

  const [usage, setUsage] = useState<{
    filesCount: number;
    foldersCount: number;
    favoritesCount: number;
    totalJobs: number;
    completedJobs: number;
    todayJobs: number;
    dailyJobQuota: number;
    remainingDailyJobs: number;
    storageUsedBytes: number;
    storageQuotaBytes: number;
  } | null>(null);

  const [files, setFiles] = useState<WorkspaceFileItem[]>([]);
  const [folders, setFolders] = useState<WorkspaceFolderItem[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("recent");
  const [newFolderName, setNewFolderName] = useState("");
  const [uploading, setUploading] = useState(false);
  const [selectedFileIds, setSelectedFileIds] = useState<string[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [previewFile, setPreviewFile] = useState<PreviewableFile | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [jobs, setJobs] = useState<WorkspaceJobItem[]>([]);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyToolFilter, setHistoryToolFilter] = useState("all");
  const [historyStatusFilter, setHistoryStatusFilter] = useState("all");
  const [favoriteToolSlugs, setFavoriteToolSlugs] = useState<string[]>([]);
  const [favoriteFiles, setFavoriteFiles] = useState<
    Array<{ id: string; name: string; extension: string; sizeBytes: number; downloadUrl: string }>
  >([]);

  const [displayName, setDisplayName] = useState(initialProfile.displayName ?? "");
  const [defaultOutputFormat, setDefaultOutputFormat] = useState("pdf");
  const [autoSaveToWorkspace, setAutoSaveToWorkspace] = useState(true);
  const [ocrLanguages, setOcrLanguages] = useState("eng");
  const [savingSettings, setSavingSettings] = useState(false);

  const loadWorkspaceData = useCallback(async () => {
    const folderQuery =
      selectedFolderId === "all" ? "" : `&folderId=${encodeURIComponent(selectedFolderId)}`;
    const [usageRes, filesRes, foldersRes, jobsRes, favRes, settingsRes] = await Promise.all([
      fetch("/api/user/usage").then((r) => r.json()),
      fetch(
        `/api/files?sort=${encodeURIComponent(sort)}&search=${encodeURIComponent(search)}${folderQuery}`,
      ).then((r) => r.json()),
      fetch("/api/folders").then((r) => r.json()),
      fetch("/api/jobs").then((r) => r.json()),
      fetch("/api/favorites").then((r) => r.json()),
      fetch("/api/user/settings").then((r) => r.json()),
    ]);

    if (usageRes?.ok) setUsage(usageRes.data);
    if (filesRes?.ok) setFiles(filesRes.data.files ?? []);
    if (foldersRes?.ok) setFolders(foldersRes.data.folders ?? []);
    if (jobsRes?.ok) setJobs(jobsRes.data.jobs ?? []);
    if (favRes?.ok) {
      setFavoriteToolSlugs(favRes.data.favoriteToolSlugs ?? []);
      setFavoriteFiles(favRes.data.favoriteFiles ?? []);
    }
    if (settingsRes?.ok && settingsRes.data) {
      setDefaultOutputFormat(settingsRes.data.defaultOutputFormat ?? "pdf");
      setAutoSaveToWorkspace(Boolean(settingsRes.data.autoSaveToWorkspace ?? true));
      setOcrLanguages(settingsRes.data.ocrLanguages ?? "eng");
    }
  }, [search, selectedFolderId, sort]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        loadWorkspaceData().catch(() => undefined);
      }
    });
    return () => {
      active = false;
    };
  }, [loadWorkspaceData]);

  async function handleTransferGuestFiles() {
    setTransferring(true);
    try {
      const res = await fetch("/api/guest/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transferAll: true }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json?.error?.message ?? "Transfer failed.");
      }
      toast.success(
        `Imported ${json.data.transferredFilesCount} guest file(s) into your workspace.`,
      );
      setTransferableCount(0);
      await loadWorkspaceData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setTransferring(false);
    }
  }

  async function handleUploadFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    try {
      const fd = new FormData();
      for (const f of Array.from(fileList)) fd.append("files", f);
      fd.append("kind", "WORKSPACE");
      if (selectedFolderId !== "all" && selectedFolderId !== "root") {
        fd.append("folderId", selectedFolderId);
      }
      const res = await fetch("/api/files", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json?.error?.message ?? "Upload failed.");
      toast.success(`Uploaded ${json.data.files.length} file(s).`);
      await loadWorkspaceData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleCreateFolder(e: React.FormEvent) {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      const res = await fetch("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newFolderName.trim() }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json?.error?.message ?? "Failed to create folder.");
      setNewFolderName("");
      toast.success("Folder created.");
      await loadWorkspaceData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create folder.");
    }
  }

  async function handleRenameFile(file: WorkspaceFileItem) {
    const next = window.prompt("Rename file:", file.name);
    if (!next || next === file.name) return;
    const res = await fetch(`/api/files/${file.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next }),
    });
    if (res.ok) {
      toast.success("File renamed.");
      await loadWorkspaceData();
    }
  }

  async function handleCopyFile(file: WorkspaceFileItem) {
    const res = await fetch(`/api/files/${file.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ copy: true }),
    });
    if (res.ok) {
      toast.success("Created file copy.");
      await loadWorkspaceData();
    }
  }

  async function handleMoveFile(file: WorkspaceFileItem, folderId: string | null) {
    const res = await fetch(`/api/files/${file.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folderId }),
    });
    if (res.ok) {
      toast.success("Moved file.");
      await loadWorkspaceData();
    }
  }

  async function handleFavoriteFile(fileId: string) {
    await fetch("/api/favorites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileId }),
    });
    await loadWorkspaceData();
  }

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  async function handleDeleteFile(fileId: string) {
    const res = await fetch(`/api/files/${fileId}`, { method: "DELETE" });
    if (res.ok) {
      setSelectedFileIds((prev) => prev.filter((id) => id !== fileId));
      toast.success("File deleted.");
      await loadWorkspaceData();
    }
  }

  async function handleBulkDeleteFiles() {
    if (selectedFileIds.length === 0) return;
    setBulkDeleting(true);
    try {
      const results = await Promise.all(
        selectedFileIds.map((id) => fetch(`/api/files/${id}`, { method: "DELETE" })),
      );
      const deletedCount = results.filter((r) => r.ok).length;
      setSelectedFileIds([]);
      if (deletedCount > 0) {
        toast.success(`Deleted ${deletedCount} file${deletedCount > 1 ? "s" : ""}.`);
        await loadWorkspaceData();
      } else {
        toast.error("Could not delete selected files.");
      }
    } finally {
      setBulkDeleting(false);
    }
  }

  function toggleSelectFile(fileId: string) {
    setSelectedFileIds((prev) =>
      prev.includes(fileId) ? prev.filter((id) => id !== fileId) : [...prev, fileId],
    );
  }

  const allVisibleSelected =
    files.length > 0 && files.every((f) => selectedFileIds.includes(f.id));

  function toggleSelectAllFiles() {
    if (allVisibleSelected) {
      setSelectedFileIds([]);
    } else {
      setSelectedFileIds(files.map((f) => f.id));
    }
  }

  const historyToolOptions = useMemo(
    () => Array.from(new Set(jobs.map((j) => j.toolSlug))).sort(),
    [jobs],
  );

  const filteredJobs = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    return jobs.filter((j) => {
      if (historyToolFilter !== "all" && j.toolSlug !== historyToolFilter) return false;
      if (historyStatusFilter !== "all" && j.status !== historyStatusFilter) return false;
      if (!q) return true;
      return (
        j.toolSlug.toLowerCase().includes(q) ||
        (j.outputFile?.name.toLowerCase().includes(q) ?? false) ||
        j.status.toLowerCase().includes(q)
      );
    });
  }, [jobs, historyQuery, historyToolFilter, historyStatusFilter]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetch("/api/user/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          defaultOutputFormat,
          autoSaveToWorkspace,
          ocrLanguages,
        }),
      });
      if (!res.ok) throw new Error("Failed to update settings.");
      toast.success("Workspace preferences saved.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save settings.");
    } finally {
      setSavingSettings(false);
    }
  }

  const usedBytes = usage?.storageUsedBytes ?? 0;
  const quotaBytes = usage?.storageQuotaBytes ?? initialProfile.storageQuotaBytes;
  const storagePct = Math.min(100, Math.round((usedBytes / Math.max(1, quotaBytes)) * 100));
  const favToolDefs = TOOL_REGISTRY.filter((t) => favoriteToolSlugs.includes(t.slug));
  const favFileIds = new Set(favoriteFiles.map((f) => f.id));

  return (
    <div className="w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Welcome back, {displayName || initialProfile.email || "Workspace User"}
          </h1>
          <p className="text-xs text-muted-foreground">
            AngkorGate Subject: <code className="font-mono">{initialProfile.angkorGateSubject}</code>{" "}
            &bull; Role: <Badge variant="secondary">{initialProfile.applicationRole}</Badge>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => loadWorkspaceData()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button size="sm" asChild>
            <Link href="/tools">Launch a Tool</Link>
          </Button>
        </div>
      </div>

      {/* Explicit Opt-In Guest-to-Account Transfer Banner */}
      {transferableCount > 0 && (
        <Card className="flex flex-col items-start justify-between gap-4 border-primary/40 bg-primary/5 p-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <div>
              <h3 className="text-sm font-semibold">
                Import {transferableCount} Eligible Guest File{transferableCount > 1 ? "s" : ""}?
              </h3>
              <p className="text-xs text-muted-foreground">
                We detected files from your active Guest Mode session. Import them now to remove the
                1-hour temporary expiration and store them permanently in your account.
              </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button size="sm" onClick={handleTransferGuestFiles} disabled={transferring}>
              {transferring ? "Importing..." : "Import Guest Files"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setTransferableCount(0)}>
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      {/* Workspace Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="overview" className="gap-1.5">
            <LayoutDashboard className="h-3.5 w-3.5" />
            Overview
          </TabsTrigger>
          <TabsTrigger value="files" className="gap-1.5">
            <FolderIcon className="h-3.5 w-3.5" />
            My Files &amp; Folders
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5">
            <History className="h-3.5 w-3.5" />
            Processing History
          </TabsTrigger>
          <TabsTrigger value="favorites" className="gap-1.5">
            <Star className="h-3.5 w-3.5" />
            Favorites
          </TabsTrigger>
          <TabsTrigger value="settings" className="gap-1.5">
            <Settings className="h-3.5 w-3.5" />
            Settings &amp; Security
          </TabsTrigger>
        </TabsList>

        {/* OVERVIEW */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Total Stored Files</p>
              <p className="text-2xl font-bold">{usage?.filesCount ?? files.length}</p>
              <p className="text-xs text-muted-foreground">
                Across {usage?.foldersCount ?? folders.length} folders
              </p>
            </Card>
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Processed Documents</p>
              <p className="text-2xl font-bold">{usage?.completedJobs ?? 0}</p>
              <p className="text-xs text-muted-foreground">
                {usage?.totalJobs ?? jobs.length} total jobs submitted
              </p>
            </Card>
            <Card className="p-5 space-y-2">
              <div className="flex justify-between text-xs">
                <span className="font-medium text-muted-foreground">Storage Used</span>
                <span className="font-semibold">{storagePct}%</span>
              </div>
              <Progress value={storagePct} />
              <p className="text-xs text-muted-foreground">
                {formatBytes(usedBytes)} of {formatBytes(quotaBytes)}
              </p>
            </Card>
            <Card className="p-5 space-y-1">
              <p className="text-xs font-medium text-muted-foreground">Remaining Daily Quota</p>
              <p className="text-2xl font-bold">
                {usage?.remainingDailyJobs ?? initialProfile.dailyJobQuota}
              </p>
              <p className="text-xs text-muted-foreground">
                of {usage?.dailyJobQuota ?? initialProfile.dailyJobQuota} daily jobs
              </p>
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">Recent Processing Jobs</h3>
                <Button variant="ghost" size="sm" onClick={() => setActiveTab("history")}>
                  View All
                </Button>
              </div>
              {jobs.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No jobs processed yet. Launch any tool to begin!
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {jobs.slice(0, 6).map((j) => (
                    <div
                      key={j.id}
                      className="flex items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-semibold">{j.toolSlug}</p>
                        <p className="text-muted-foreground">
                          {new Date(j.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            j.status === "COMPLETED"
                              ? "success"
                              : j.status === "FAILED"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {j.status}
                        </Badge>
                        {j.outputFile && (
                          <Button size="sm" variant="outline" className="h-7 text-xs" asChild>
                            <a href={j.outputFile.downloadUrl} download={j.outputFile.name}>
                              Download
                            </a>
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-semibold">Recent Workspace Files</h3>
              {files.length === 0 ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  Your private cloud workspace is empty.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {files.slice(0, 6).map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">{f.name}</p>
                        <p className="text-muted-foreground">{formatBytes(f.sizeBytes)}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs"
                          onClick={() => setPreviewFile(f)}
                        >
                          <Eye className="h-3 w-3" />
                          Preview
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-xs" asChild>
                          <a href={f.downloadUrl} download={f.name}>
                            <ArrowDownToLine className="h-3 w-3" />
                            Download
                          </a>
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </TabsContent>

        {/* MY FILES & FOLDERS */}
        <TabsContent value="files" className="space-y-5">
          <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
            {/* Folders Sidebar */}
            <Card className="p-4 space-y-4 h-fit">
              <form onSubmit={handleCreateFolder} className="flex gap-1.5">
                <Input
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder..."
                  className="h-8 text-xs"
                />
                <Button type="submit" size="sm" variant="secondary">
                  <FolderPlus className="h-3.5 w-3.5" />
                </Button>
              </form>

              <div className="space-y-1 text-sm">
                <button
                  type="button"
                  onClick={() => setSelectedFolderId("all")}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs font-medium cursor-pointer ${
                    selectedFolderId === "all" ? "bg-primary/10 text-primary" : "hover:bg-secondary"
                  }`}
                >
                  <span>All Workspace Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedFolderId("root")}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs font-medium cursor-pointer ${
                    selectedFolderId === "root"
                      ? "bg-primary/10 text-primary"
                      : "hover:bg-secondary"
                  }`}
                >
                  <span>Unfiled (Root)</span>
                </button>

                {folders.map((fld) => (
                  <div
                    key={fld.id}
                    className={`flex items-center justify-between rounded-lg px-3 py-1.5 text-xs ${
                      selectedFolderId === fld.id
                        ? "bg-primary/10 text-primary font-semibold"
                        : "hover:bg-secondary"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedFolderId(fld.id)}
                      className="flex items-center gap-2 truncate cursor-pointer"
                    >
                      <FolderIcon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{fld.name}</span>
                    </button>
                    <span className="text-[10px] text-muted-foreground">{fld.filesCount}</span>
                  </div>
                ))}
              </div>
            </Card>

            {/* File Table */}
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search your files..."
                    className="h-9 pl-9 text-xs"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                    className="h-9 rounded-lg border border-input bg-card px-2.5 text-xs"
                  >
                    <option value="recent">Newest First</option>
                    <option value="name">Name (A-Z)</option>
                    <option value="size">Largest First</option>
                  </select>

                  <label className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    {uploading ? "Uploading..." : "Upload Files"}
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => handleUploadFiles(e.target.files)}
                    />
                  </label>
                </div>
              </div>

              {files.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-secondary/40 px-3 py-2 text-xs">
                  <label className="inline-flex items-center gap-2 font-medium text-foreground cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllFiles}
                      aria-label="Select all visible files"
                      className="h-3.5 w-3.5 rounded border-input accent-primary cursor-pointer"
                    />
                    <span>
                      {selectedFileIds.length > 0
                        ? `${selectedFileIds.length} selected`
                        : `Select all (${files.length})`}
                    </span>
                  </label>

                  {selectedFileIds.length > 0 && (
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => setSelectedFileIds([])}
                      >
                        Clear
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        disabled={bulkDeleting}
                        onClick={handleBulkDeleteFiles}
                      >
                        <Trash2 className="h-3 w-3" />
                        {bulkDeleting ? "Deleting..." : `Delete (${selectedFileIds.length})`}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {files.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  No files match this filter. Upload documents or run any productivity tool.
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {files.map((f) => {
                    const exp = formatExpirationLabel(f.expiresAt, nowMs);
                    const isChecked = selectedFileIds.includes(f.id);
                    return (
                      <div
                        key={f.id}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectFile(f.id)}
                            aria-label={`Select ${f.name}`}
                            className="h-3.5 w-3.5 shrink-0 rounded border-input accent-primary cursor-pointer"
                          />
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <FileText className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-semibold text-sm">{f.name}</p>
                            <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                              <span>{formatBytes(f.sizeBytes)}</span>
                              <span>&bull;</span>
                              <span>{f.kind}</span>
                              <span>&bull;</span>
                              <span>{new Date(f.createdAt).toLocaleDateString()}</span>
                              {exp ? (
                                <Badge
                                  variant={exp.isExpiringSoon ? "warning" : "outline"}
                                  className="ml-1 gap-1 px-1.5 py-0 text-[10px]"
                                >
                                  <Clock className="h-2.5 w-2.5" />
                                  {exp.label}
                                </Badge>
                              ) : (
                                <Badge variant="secondary" className="ml-1 px-1.5 py-0 text-[10px]">
                                  Permanent
                                </Badge>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1">
                          <select
                            value={f.folderId ?? ""}
                            onChange={(e) => handleMoveFile(f, e.target.value || null)}
                            className="h-7 rounded border border-input bg-card px-2 text-[11px]"
                            title="Move to folder"
                          >
                            <option value="">Root</option>
                            {folders.map((fld) => (
                              <option key={fld.id} value={fld.id}>
                                {fld.name}
                              </option>
                            ))}
                          </select>

                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setPreviewFile(f)}
                            title="Preview & Share"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleFavoriteFile(f.id)}
                            title="Favorite"
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${
                                favFileIds.has(f.id) ? "fill-amber-400 text-amber-400" : ""
                              }`}
                            />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleRenameFile(f)}
                            title="Rename"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => handleCopyFile(f)}
                            title="Duplicate"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </Button>
                          <Button variant="outline" size="sm" className="h-7 text-xs" asChild>
                            <a href={f.downloadUrl} download={f.name}>
                              Download
                            </a>
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive"
                            onClick={() => handleDeleteFile(f.id)}
                            title="Delete"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        </TabsContent>

        {/* HISTORY */}
        <TabsContent value="history">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">
                Full Processing History ({filteredJobs.length}
                {filteredJobs.length !== jobs.length ? ` of ${jobs.length}` : ""})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-48 sm:w-56">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={historyQuery}
                    onChange={(e) => setHistoryQuery(e.target.value)}
                    placeholder="Filter tool or file..."
                    aria-label="Search processing history"
                    className="h-8 pl-8 text-xs"
                  />
                </div>
                <select
                  value={historyToolFilter}
                  onChange={(e) => setHistoryToolFilter(e.target.value)}
                  aria-label="Filter by tool"
                  className="h-8 rounded-lg border border-input bg-card px-2.5 text-xs"
                >
                  <option value="all">All tools</option>
                  {historyToolOptions.map((slug) => (
                    <option key={slug} value={slug}>
                      {slug}
                    </option>
                  ))}
                </select>
                <select
                  value={historyStatusFilter}
                  onChange={(e) => setHistoryStatusFilter(e.target.value)}
                  aria-label="Filter by status"
                  className="h-8 rounded-lg border border-input bg-card px-2.5 text-xs"
                >
                  <option value="all">All statuses</option>
                  <option value="COMPLETED">Completed</option>
                  <option value="FAILED">Failed</option>
                  <option value="PROCESSING">Processing</option>
                </select>
              </div>
            </div>

            {filteredJobs.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {jobs.length === 0
                  ? "No processing jobs recorded yet."
                  : "No processing jobs match your current filters."}
              </p>
            ) : (
              <div className="divide-y divide-border">
                {filteredJobs.map((j) => (
                  <div
                    key={j.id}
                    className="flex items-center justify-between gap-3 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{j.toolSlug}</p>
                      <p className="truncate text-muted-foreground">
                        {new Date(j.createdAt).toLocaleString()}
                        {j.durationMs ? ` • ${(j.durationMs / 1000).toFixed(2)}s` : ""}
                        {j.outputFile ? ` • ${j.outputFile.name}` : ""}
                      </p>
                      {j.errorMessage && (
                        <p className="mt-1 text-destructive">{j.errorMessage}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge
                        variant={
                          j.status === "COMPLETED"
                            ? "success"
                            : j.status === "FAILED"
                              ? "destructive"
                              : "secondary"
                        }
                      >
                        {j.status}
                      </Badge>
                      {j.outputFile && (
                        <Button size="sm" variant="outline" className="h-8 shrink-0 text-xs" asChild>
                          <a href={j.outputFile.downloadUrl} download={j.outputFile.name}>
                            Download ({formatBytes(j.outputFile.sizeBytes)})
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </TabsContent>

        {/* FAVORITES */}
        <TabsContent value="favorites" className="space-y-6">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Favorite Tools</h3>
            {favToolDefs.length === 0 ? (
              <Card className="p-6 text-xs text-muted-foreground">
                Click the star icon on any tool card to pin it here.
              </Card>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {favToolDefs.map((t) => (
                  <ToolCard key={t.slug} tool={t} />
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Starred Files</h3>
            {favoriteFiles.length === 0 ? (
              <Card className="p-6 text-xs text-muted-foreground">
                Star any file in My Files to pin it here.
              </Card>
            ) : (
              <Card className="divide-y divide-border p-4">
                {favoriteFiles.map((f) => (
                  <div key={f.id} className="flex items-center justify-between py-2.5 text-xs">
                    <span className="font-medium">{f.name}</span>
                    <Button size="sm" variant="outline" className="h-7" asChild>
                      <a href={f.downloadUrl} download={f.name}>
                        Download
                      </a>
                    </Button>
                  </div>
                ))}
              </Card>
            )}
          </div>
        </TabsContent>

        {/* SETTINGS & SECURITY */}
        <TabsContent value="settings" className="grid gap-6 lg:grid-cols-2">
          <Card className="p-6 space-y-4">
            <h3 className="text-base font-semibold">Workspace Preferences (EKASAAR)</h3>
            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div className="space-y-1.5">
                <Label>Display Name</Label>
                <Input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your workspace name"
                />
              </div>

              <div className="space-y-1.5">
                <Label>Default Output Format</Label>
                <select
                  value={defaultOutputFormat}
                  onChange={(e) => setDefaultOutputFormat(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm"
                >
                  <option value="pdf">PDF (.pdf)</option>
                  <option value="docx">Word (.docx)</option>
                  <option value="png">PNG (.png)</option>
                  <option value="webp">WebP (.webp)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label>Default OCR Language</Label>
                <Input
                  value={ocrLanguages}
                  onChange={(e) => setOcrLanguages(e.target.value)}
                  placeholder="eng"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-border p-3">
                <div>
                  <p className="text-sm font-medium">Auto-Save Processed Outputs</p>
                  <p className="text-xs text-muted-foreground">
                    Automatically retain generated documents in My Files
                  </p>
                </div>
                <Switch checked={autoSaveToWorkspace} onCheckedChange={setAutoSaveToWorkspace} />
              </div>

              <Button type="submit" disabled={savingSettings}>
                {savingSettings ? "Saving..." : "Save Workspace Preferences"}
              </Button>
            </form>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              <h3 className="text-base font-semibold">Identity &amp; Security (AngkorGate IAM)</h3>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Your login credentials, WebAuthn Passkeys, multi-factor authentication (TOTP/OTP),
              email verification, and active identity sessions are managed centrally in AngkorGate
              IAM. EKASAAR never stores passwords.
            </p>
            <div className="rounded-xl bg-secondary/60 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subject (`sub`)</span>
                <code className="font-mono">{initialProfile.angkorGateSubject}</code>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Verified Email</span>
                <span>{initialProfile.email ?? "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">AngkorGate IdP Roles</span>
                <span>{initialProfile.idpRoles.join(", ") || "USER"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">EKASAAR Application Role</span>
                <Badge variant="secondary">{initialProfile.applicationRole}</Badge>
              </div>
            </div>

            <Button variant="outline" asChild>
              <a href={angkorGateAccountUrl} target="_blank" rel="noreferrer">
                Manage Passkeys, MFA &amp; Sessions in AngkorGate
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Button>
          </Card>
        </TabsContent>
      </Tabs>
      <FilePreviewDrawer file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
