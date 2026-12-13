"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  RefreshCw,
  ScrollText,
  Server,
  ShieldAlert,
  Sliders,
  Trash2,
  Users,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/primitives";
import { formatBytes } from "@/lib/utils";

interface AdminUserRow {
  id: string;
  angkorGateSubject: string;
  email: string | null;
  displayName: string | null;
  applicationRole: "USER" | "ADMIN" | "SUPER_ADMIN";
  idpRoles: string[];
  isSuspended: boolean;
  dailyJobQuota: number;
  storageQuotaBytes: number;
  filesCount: number;
  jobsCount: number;
  lastLoginAt: string | null;
}

interface AdminToolRow {
  slug: string;
  name: string;
  categoryName: string;
  processingEngine: string;
  accessLevel: "PUBLIC_GUEST" | "AUTHENTICATED" | "ADMIN_ONLY";
  guestEnabled: boolean;
  isEnabled: boolean;
  maxFileSizeBytes: number;
  maxFilesCount: number;
  jobsCount: number;
}

export function AdminDashboardClient({ actorRole }: { actorRole: string }) {
  const [analytics, setAnalytics] = useState<{
    overview: Record<string, number>;
    system: {
      storageProvider: string;
      angkorGateUrl: string;
      angkorGateIssuer: string;
      ocrEnabled: boolean;
      ocrLanguages: string[];
      queueHealth: {
        mode: string;
        redisConnected: boolean;
        localActiveCount: number;
        localPendingCount: number;
      };
      aiHealth: { available: boolean; engine: string; details: string };
      workers: Array<Record<string, unknown>>;
    };
    auditLogs: Array<{
      id: string;
      action: string;
      targetType: string;
      targetId: string | null;
      actorName: string;
      actorRole: string | null;
      createdAt: string;
    }>;
  } | null>(null);

  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [tools, setTools] = useState<AdminToolRow[]>([]);
  const [toolSearch, setToolSearch] = useState("");

  const [guestPolicy, setGuestPolicy] = useState({
    enabled: true,
    maxFileSizeBytes: 25 * 1024 * 1024,
    maxFilesPerJob: 10,
    maxConcurrentJobs: 2,
    dailyJobQuota: 25,
    sessionTtlSeconds: 86400,
    fileRetentionSeconds: 3600,
    maxPdfPages: 200,
    maxImageDimension: 8192,
    maxTempStorageBytes: 250 * 1024 * 1024,
  });

  const loadAll = useCallback(async () => {
    const [anRes, usRes, tlRes, gpRes] = await Promise.all([
      fetch("/api/admin/analytics").then((r) => r.json()),
      fetch(`/api/admin/users?search=${encodeURIComponent(userSearch)}`).then((r) => r.json()),
      fetch("/api/admin/tools").then((r) => r.json()),
      fetch("/api/admin/guest-settings").then((r) => r.json()),
    ]);

    if (anRes?.ok) setAnalytics(anRes.data);
    if (usRes?.ok) setUsers(usRes.data.users ?? []);
    if (tlRes?.ok) setTools(tlRes.data.tools ?? []);
    if (gpRes?.ok) setGuestPolicy(gpRes.data);
  }, [userSearch]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        loadAll().catch(() => undefined);
      }
    });
    return () => {
      active = false;
    };
  }, [loadAll]);

  async function handleRunCleanup() {
    const res = await fetch("/api/admin/analytics", { method: "POST" });
    const json = await res.json();
    if (json?.ok) {
      toast.success(
        `Cleanup finished: ${json.data.deletedFilesCount} expired files deleted, ${json.data.expiredJobsCount} jobs expired.`,
      );
      await loadAll();
    }
  }

  async function handleUpdateUser(
    userId: string,
    patch: Partial<Pick<AdminUserRow, "applicationRole" | "isSuspended" | "dailyJobQuota">>,
  ) {
    const res = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, ...patch }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      toast.error(json?.error?.message ?? "Failed to update user.");
      return;
    }
    toast.success("Application user settings updated.");
    await loadAll();
  }

  async function handleUpdateTool(
    slug: string,
    patch: Partial<Pick<AdminToolRow, "isEnabled" | "guestEnabled" | "accessLevel" | "maxFileSizeBytes">>,
  ) {
    const res = await fetch("/api/admin/tools", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug, ...patch }),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      toast.error(json?.error?.message ?? "Failed to update tool.");
      return;
    }
    toast.success(`Updated tool ${slug}.`);
    await loadAll();
  }

  async function handleSaveGuestPolicy(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/guest-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(guestPolicy),
    });
    const json = await res.json();
    if (!res.ok || !json.ok) {
      toast.error(json?.error?.message ?? "Failed to save guest policy.");
      return;
    }
    toast.success("Guest policy saved and active.");
  }

  const ov = analytics?.overview ?? {};
  const filteredTools = tools.filter(
    (t) =>
      !toolSearch.trim() ||
      t.name.toLowerCase().includes(toolSearch.toLowerCase()) ||
      t.slug.includes(toolSearch.toLowerCase()),
  );

  return (
    <div className="w-full px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">EKASAAR Admin Control Plane</h1>
            <p className="text-xs text-muted-foreground">
              Server-verified role: <Badge variant="default">{actorRole}</Badge>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleRunCleanup}>
            <Trash2 className="h-3.5 w-3.5" />
            Purge Expired Guest Files
          </Button>
          <Button variant="secondary" size="sm" onClick={() => loadAll()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      <Tabs defaultValue="overview">
        <TabsList className="flex flex-wrap h-auto gap-1">
          <TabsTrigger value="overview" className="gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            Overview &amp; Health
          </TabsTrigger>
          <TabsTrigger value="users" className="gap-1.5">
            <Users className="h-3.5 w-3.5" />
            Users ({users.length})
          </TabsTrigger>
          <TabsTrigger value="tools" className="gap-1.5">
            <Wrench className="h-3.5 w-3.5" />
            Tools ({tools.length})
          </TabsTrigger>
          <TabsTrigger value="guest" className="gap-1.5">
            <Sliders className="h-3.5 w-3.5" />
            Guest Settings
          </TabsTrigger>
          <TabsTrigger value="system" className="gap-1.5">
            <ScrollText className="h-3.5 w-3.5" />
            System &amp; Audit Logs
          </TabsTrigger>
        </TabsList>

        {/* OVERVIEW */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-5">
              <p className="text-xs text-muted-foreground">Registered Users</p>
              <p className="mt-1 text-2xl font-bold">{ov.registeredUsers ?? 0}</p>
              <p className="text-xs text-muted-foreground">{ov.activeUsers ?? 0} active (7d)</p>
            </Card>
            <Card className="p-5">
              <p className="text-xs text-muted-foreground">Active Guest Sessions</p>
              <p className="mt-1 text-2xl font-bold">{ov.activeGuestSessions ?? 0}</p>
              <p className="text-xs text-muted-foreground">Isolated HTTP-only sessions</p>
            </Card>
            <Card className="p-5">
              <p className="text-xs text-muted-foreground">Processing Jobs</p>
              <p className="mt-1 text-2xl font-bold">{ov.totalJobs ?? 0}</p>
              <p className="text-xs text-muted-foreground">
                {ov.completedJobs ?? 0} completed &bull; {ov.failedJobs ?? 0} failed
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs text-muted-foreground">Private Storage Usage</p>
              <p className="mt-1 text-2xl font-bold">{formatBytes(ov.totalStorageBytes ?? 0)}</p>
              <p className="text-xs text-muted-foreground">{ov.totalStoredFiles ?? 0} live files</p>
            </Card>
          </div>

          {analytics?.system && (
            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold">Queue, Storage &amp; Identity Infrastructure</h3>
                </div>
                <div className="divide-y divide-border text-xs">
                  <div className="flex justify-between py-2">
                    <span className="text-muted-foreground">Active Queue Engine</span>
                    <Badge variant={analytics.system.queueHealth.redisConnected ? "success" : "secondary"}>
                      {analytics.system.queueHealth.mode}
                    </Badge>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-muted-foreground">Storage Provider</span>
                    <span className="font-mono uppercase">{analytics.system.storageProvider}</span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-muted-foreground">AngkorGate Issuer</span>
                    <span className="font-mono">{analytics.system.angkorGateIssuer}</span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-muted-foreground">AI Segmentation Worker</span>
                    <Badge variant={analytics.system.aiHealth.available ? "success" : "warning"}>
                      {analytics.system.aiHealth.engine} (
                      {analytics.system.aiHealth.available ? "Ready" : "Not Configured"})
                    </Badge>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-muted-foreground">OCR Languages</span>
                    <span>{analytics.system.ocrLanguages.join(", ")}</span>
                  </div>
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <h3 className="text-sm font-semibold">BullMQ Worker Heartbeats</h3>
                {analytics.system.workers.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4">
                    No standalone BullMQ worker daemons registered yet. Jobs run via the built-in
                    async worker dispatcher until Redis + `bun run dev:workers` are started.
                  </p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {analytics.system.workers.map((w, idx) => (
                      <div key={idx} className="rounded-lg border border-border p-3">
                        <p className="font-mono font-semibold">{String(w.workerId ?? "worker")}</p>
                        <p className="text-muted-foreground">
                          Type: {String(w.type)} &bull; Last heartbeat: {String(w.updatedAt)}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          )}
        </TabsContent>

        {/* USERS */}
        <TabsContent value="users">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Application User Profiles</h3>
                <p className="text-xs text-muted-foreground">
                  Manages EKASAAR application permissions and suspension only. Identity-provider
                  roles remain governed in AngkorGate Console.
                </p>
              </div>
              <Input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search email, name, or AngkorGate sub..."
                className="max-w-xs h-9 text-xs"
              />
            </div>

            <div className="divide-y divide-border">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div>
                    <p className="font-semibold text-sm">
                      {u.displayName ?? "Unnamed"}{" "}
                      <span className="font-normal text-muted-foreground">({u.email ?? "no email"})</span>
                    </p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      sub: {u.angkorGateSubject} &bull; Files: {u.filesCount} &bull; Jobs: {u.jobsCount}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={u.applicationRole}
                      disabled={actorRole !== "SUPER_ADMIN" && u.applicationRole === "SUPER_ADMIN"}
                      onChange={(e) =>
                        handleUpdateUser(u.id, {
                          applicationRole: e.target.value as AdminUserRow["applicationRole"],
                        })
                      }
                      className="h-8 rounded-lg border border-input bg-card px-2 text-xs"
                    >
                      <option value="USER">USER</option>
                      <option value="ADMIN">ADMIN</option>
                      {actorRole === "SUPER_ADMIN" && (
                        <option value="SUPER_ADMIN">SUPER_ADMIN</option>
                      )}
                    </select>

                    <Button
                      size="sm"
                      variant={u.isSuspended ? "default" : "destructive"}
                      onClick={() => handleUpdateUser(u.id, { isSuspended: !u.isSuspended })}
                    >
                      {u.isSuspended ? "Unsuspend" : "Suspend"}
                    </Button>
                  </div>
                </div>
              ))}
              {users.length === 0 && (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  No synchronized AngkorGate users match your search.
                </p>
              )}
            </div>
          </Card>
        </TabsContent>

        {/* TOOLS */}
        <TabsContent value="tools">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Central Tool Registry Configuration</h3>
                <p className="text-xs text-muted-foreground">
                  Enable or disable tools, toggle Guest Mode availability, and enforce access levels.
                </p>
              </div>
              <Input
                value={toolSearch}
                onChange={(e) => setToolSearch(e.target.value)}
                placeholder="Filter 43 tools..."
                className="max-w-xs h-9 text-xs"
              />
            </div>

            <div className="divide-y divide-border">
              {filteredTools.map((t) => (
                <div
                  key={t.slug}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div>
                    <p className="text-sm font-semibold">
                      {t.name}{" "}
                      <span className="font-mono text-xs text-muted-foreground">({t.slug})</span>
                    </p>
                    <p className="text-muted-foreground">
                      {t.categoryName} &bull; Engine: {t.processingEngine} &bull; Max:{" "}
                      {formatBytes(t.maxFileSizeBytes)} &bull; Jobs run: {t.jobsCount}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      value={t.accessLevel}
                      onChange={(e) =>
                        handleUpdateTool(t.slug, {
                          accessLevel: e.target.value as AdminToolRow["accessLevel"],
                        })
                      }
                      className="h-8 rounded-lg border border-input bg-card px-2 text-xs"
                    >
                      <option value="PUBLIC_GUEST">PUBLIC_GUEST</option>
                      <option value="AUTHENTICATED">AUTHENTICATED</option>
                      <option value="ADMIN_ONLY">ADMIN_ONLY</option>
                    </select>

                    <label className="flex items-center gap-1.5">
                      <span>Guest</span>
                      <Switch
                        checked={t.guestEnabled}
                        onCheckedChange={(checked) =>
                          handleUpdateTool(t.slug, { guestEnabled: checked })
                        }
                      />
                    </label>

                    <label className="flex items-center gap-1.5">
                      <span>Enabled</span>
                      <Switch
                        checked={t.isEnabled}
                        onCheckedChange={(checked) =>
                          handleUpdateTool(t.slug, { isEnabled: checked })
                        }
                      />
                    </label>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </TabsContent>

        {/* GUEST SETTINGS */}
        <TabsContent value="guest">
          <Card className="max-w-2xl p-6">
            <form onSubmit={handleSaveGuestPolicy} className="space-y-4">
              <div className="flex items-center justify-between border-b border-border pb-4">
                <div>
                  <h3 className="text-base font-semibold">Guest Mode Access &amp; Quotas</h3>
                  <p className="text-xs text-muted-foreground">
                    Enforced dynamically on all anonymous uploads and background jobs.
                  </p>
                </div>
                <Switch
                  checked={guestPolicy.enabled}
                  onCheckedChange={(checked) =>
                    setGuestPolicy((p) => ({ ...p, enabled: checked }))
                  }
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Max File Size (MB)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    value={Math.round(guestPolicy.maxFileSizeBytes / (1024 * 1024))}
                    onChange={(e) =>
                      setGuestPolicy((p) => ({
                        ...p,
                        maxFileSizeBytes: Math.max(1, Number(e.target.value)) * 1024 * 1024,
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Daily Job Quota</Label>
                  <Input
                    type="number"
                    min={1}
                    max={1000}
                    value={guestPolicy.dailyJobQuota}
                    onChange={(e) =>
                      setGuestPolicy((p) => ({ ...p, dailyJobQuota: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Max Files Per Operation</Label>
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    value={guestPolicy.maxFilesPerJob}
                    onChange={(e) =>
                      setGuestPolicy((p) => ({ ...p, maxFilesPerJob: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Max Concurrent Jobs</Label>
                  <Input
                    type="number"
                    min={1}
                    max={10}
                    value={guestPolicy.maxConcurrentJobs}
                    onChange={(e) =>
                      setGuestPolicy((p) => ({ ...p, maxConcurrentJobs: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Max PDF Pages</Label>
                  <Input
                    type="number"
                    min={1}
                    max={2000}
                    value={guestPolicy.maxPdfPages}
                    onChange={(e) =>
                      setGuestPolicy((p) => ({ ...p, maxPdfPages: Number(e.target.value) }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">File Retention (Minutes)</Label>
                  <Input
                    type="number"
                    min={5}
                    max={1440}
                    value={Math.round(guestPolicy.fileRetentionSeconds / 60)}
                    onChange={(e) =>
                      setGuestPolicy((p) => ({
                        ...p,
                        fileRetentionSeconds: Math.max(5, Number(e.target.value)) * 60,
                      }))
                    }
                  />
                </div>
              </div>

              <Button type="submit">Save Guest Policy</Button>
            </form>
          </Card>
        </TabsContent>

        {/* AUDIT LOGS */}
        <TabsContent value="system">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-semibold">Recent Security &amp; Administration Audit Logs</h3>
            <div className="divide-y divide-border text-xs">
              {(analytics?.auditLogs ?? []).map((log) => (
                <div key={log.id} className="flex flex-wrap items-center justify-between py-2.5">
                  <div>
                    <span className="font-mono font-semibold text-primary">{log.action}</span>{" "}
                    <span className="text-muted-foreground">
                      on {log.targetType} {log.targetId ? `(${log.targetId})` : ""}
                    </span>
                  </div>
                  <div className="text-muted-foreground">
                    {log.actorName} ({log.actorRole ?? "USER"}) &bull;{" "}
                    {new Date(log.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
              {(analytics?.auditLogs ?? []).length === 0 && (
                <p className="py-8 text-center text-muted-foreground">No audit log entries yet.</p>
              )}
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
