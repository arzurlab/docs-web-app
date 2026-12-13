"use client";

import React, { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import {
  ArrowRight,
  ChevronDown,
  ExternalLink,
  FolderOpen,
  History,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Star,
  Sun,
  UserCheck,
  X,
} from "lucide-react";
import { TOOL_CATEGORIES, TOOL_REGISTRY } from "@ekasaar/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DynamicToolIcon } from "@/components/ui/tool-icon";
import { BrandLogo } from "@/components/layout/brand-logo";
import { CommandPalette } from "@/components/layout/command-palette";
import { getCategoryStyle } from "@/components/tools/tool-card";
import { useSessionStore } from "@/hooks/use-session-store";
import { cn } from "@/lib/utils";

const QUICK_TOOL_LINKS: Array<{
  label: string;
  href: string;
  desktopOnlyXl?: boolean;
}> = [
  { label: "Merge PDF", href: "/tools/merge-pdf", desktopOnlyXl: true },
  { label: "Split PDF", href: "/tools/split-pdf", desktopOnlyXl: true },
  { label: "Compress", href: "/tools/compress-pdf", desktopOnlyXl: true },
  { label: "Edit PDF", href: "/tools/edit-pdf", desktopOnlyXl: true },
  { label: "Workflows", href: "/workflows" },
];

function ActiveNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Read searchParams inside Suspense boundary for Next 16.5 cacheComponents compatibility
  const _group = searchParams.get("group");
  void _group;

  return (
    <>
      {QUICK_TOOL_LINKS.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "inline-flex shrink-0 items-center rounded-lg px-2.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap",
              item.desktopOnlyXl && "hidden xl:inline-flex",
              active
                ? "bg-primary/10 text-primary ring-1 ring-inset ring-primary/25"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </>
  );
}

function SiteHeaderInner() {
  const pathname = usePathname();
  const isToolFeaturePage = pathname.startsWith("/tools/");
  const { resolvedTheme, setTheme } = useTheme();
  const { isLoaded, isAuthenticated, user, accountPortalUrl } = useSessionStore();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [megaMenuOpen, setMegaMenuOpen] = useState(false);

  const megaMenuRef = useRef<HTMLDivElement | null>(null);
  const megaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const userMenuRef = useRef<HTMLDivElement | null>(null);

  const isAdmin =
    user?.applicationRole === "ADMIN" || user?.applicationRole === "SUPER_ADMIN";

  const groupedTools = useMemo(
    () =>
      TOOL_CATEGORIES.map((cat) => ({
        category: cat,
        tools: TOOL_REGISTRY.filter((t) => t.categorySlug === cat.slug),
      })).filter((g) => g.tools.length > 0),
    [],
  );

  // Dismiss mega-menu & user menu on Escape or click outside
  useEffect(() => {
    if (!megaMenuOpen && !menuOpen) return;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMegaMenuOpen(false);
        setMenuOpen(false);
      }
    }

    function handleMouseDown(e: MouseEvent) {
      const target = e.target as Node;
      if (
        megaMenuOpen &&
        megaMenuRef.current &&
        !megaMenuRef.current.contains(target) &&
        megaTriggerRef.current &&
        !megaTriggerRef.current.contains(target)
      ) {
        setMegaMenuOpen(false);
      }
      if (menuOpen && userMenuRef.current && !userMenuRef.current.contains(target)) {
        setMenuOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [megaMenuOpen, menuOpen]);

  async function handleSignOut() {
    setMenuOpen(false);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      const json = await res.json();
      if (typeof json?.data?.redirectUrl === "string") {
        window.location.href = json.data.redirectUrl;
        return;
      }
    } catch {
      // Fallback GET redirect
    }
    // Route Handler (not a Next.js page) performs server-side revocation + RP-initiated logout redirect
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `${window.location.origin}/api/auth/logout`;
  }

  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-card/90 backdrop-blur-md">
      <div
        className={cn(
          "flex h-16 items-center justify-between gap-3 px-4 sm:px-6",
          isToolFeaturePage ? "w-full" : "mx-auto max-w-[1440px]",
        )}
      >
        {/* Brand */}
        <Link
          href="/"
          onClick={() => {
            setMegaMenuOpen(false);
            setMobileOpen(false);
          }}
          className="flex shrink-0 items-center gap-2.5"
        >
          <BrandLogo priority />
        </Link>

        {/* Main Navigation */}
        <nav className="hidden lg:flex min-w-0 items-center gap-1">
          <button
            ref={megaTriggerRef}
            type="button"
            aria-expanded={megaMenuOpen}
            aria-haspopup="true"
            onClick={() => setMegaMenuOpen((prev) => !prev)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap",
              megaMenuOpen || pathname === "/tools"
                ? "bg-primary/10 text-primary ring-1 ring-inset ring-primary/25"
                : "text-foreground hover:bg-secondary",
            )}
          >
            <LayoutGrid className="h-4 w-4 shrink-0" />
            All Tools
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
                megaMenuOpen && "rotate-180",
              )}
            />
          </button>

          <div className="mx-1 h-4 w-px shrink-0 bg-border" />

          <Suspense
            fallback={QUICK_TOOL_LINKS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "inline-flex shrink-0 items-center rounded-lg px-2.5 py-1.5 text-sm font-medium text-muted-foreground whitespace-nowrap",
                  item.desktopOnlyXl && "hidden xl:inline-flex",
                )}
              >
                {item.label}
              </Link>
            ))}
          >
            <ActiveNavLinks onNavigate={() => setMegaMenuOpen(false)} />
          </Suspense>
        </nav>

        {/* Right Controls */}
        <div className="flex shrink-0 items-center gap-2">
          <CommandPalette />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle color theme"
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
          >
            <Sun className="h-4 w-4 hidden dark:block text-amber-400" />
            <Moon className="h-4 w-4 block dark:hidden text-slate-700" />
          </Button>

          {!isLoaded ? (
            <div className="h-9 w-28 animate-pulse rounded-lg bg-secondary" />
          ) : !isAuthenticated ? (
            <div className="hidden sm:flex shrink-0 items-center gap-2">
              <Badge variant="success" className="hidden 2xl:inline-flex shrink-0 whitespace-nowrap gap-1 py-1">
                <Sparkles className="h-3 w-3" />
                Guest Mode
              </Badge>
              <Button variant="outline" size="sm" className="whitespace-nowrap shrink-0" asChild>
                <a href="/api/auth/login?redirect=/dashboard">Sign In</a>
              </Button>
              <Button size="sm" className="whitespace-nowrap shrink-0" asChild>
                <Link href="/signup">Create Account</Link>
              </Button>
            </div>
          ) : (
            <div ref={userMenuRef} className="relative flex items-center gap-2">
              <Button variant="outline" size="sm" className="hidden md:inline-flex" asChild>
                <Link href="/dashboard">
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  Dashboard
                </Link>
              </Button>
              {isAdmin && (
                <Button variant="secondary" size="sm" className="hidden md:inline-flex" asChild>
                  <Link href="/admin">
                    <ShieldAlert className="h-3.5 w-3.5 text-primary" />
                    Admin
                  </Link>
                </Button>
              )}

              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-xl border border-border bg-card px-2.5 py-1.5 text-sm font-medium hover:bg-secondary cursor-pointer"
              >
                <div className="flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                  {(user?.displayName?.[0] ?? user?.email?.[0] ?? "U").toUpperCase()}
                </div>
                <span className="hidden sm:inline max-w-[120px] truncate">
                  {user?.displayName ?? user?.email ?? "Account"}
                </span>
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </button>

              {menuOpen && (
                <div className="animate-fade-in absolute right-0 top-12 z-50 w-64 rounded-xl border border-border bg-card p-2 shadow-xl">
                  <div className="border-b border-border px-3 py-2">
                    <p className="truncate text-sm font-semibold">{user?.displayName}</p>
                    <p className="truncate text-xs text-muted-foreground">{user?.email}</p>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <Badge variant="secondary" className="text-[10px]">
                        {user?.applicationRole}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] gap-1">
                        <Shield className="h-2.5 w-2.5 text-primary" />
                        AngkorGate SSO
                      </Badge>
                    </div>
                  </div>
                  <div className="py-1">
                    <Link
                      href="/dashboard"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-secondary"
                    >
                      <LayoutDashboard className="h-4 w-4 text-muted-foreground" />
                      Overview
                    </Link>
                    <Link
                      href="/dashboard?tab=files"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-secondary"
                    >
                      <FolderOpen className="h-4 w-4 text-muted-foreground" />
                      My Files
                    </Link>
                    <Link
                      href="/dashboard?tab=history"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-secondary"
                    >
                      <History className="h-4 w-4 text-muted-foreground" />
                      Recent History
                    </Link>
                    <Link
                      href="/dashboard?tab=favorites"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-secondary"
                    >
                      <Star className="h-4 w-4 text-muted-foreground" />
                      Favorites
                    </Link>
                    <Link
                      href="/dashboard?tab=settings"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm hover:bg-secondary"
                    >
                      <Settings className="h-4 w-4 text-muted-foreground" />
                      Settings
                    </Link>
                    {isAdmin && (
                      <Link
                        href="/admin"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-primary hover:bg-secondary"
                      >
                        <ShieldAlert className="h-4 w-4" />
                        Admin Control Plane
                      </Link>
                    )}
                    <a
                      href={accountPortalUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded-lg px-3 py-2 text-sm hover:bg-secondary"
                    >
                      <span className="flex items-center gap-2.5">
                        <UserCheck className="h-4 w-4 text-muted-foreground" />
                        AngkorGate Identity
                      </span>
                      <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
                    </a>
                  </div>
                  <div className="border-t border-border pt-1">
                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="lg:hidden"
            aria-label="Toggle mobile menu"
            onClick={() => setMobileOpen((v) => !v)}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
        </div>
      </div>

      {/* Desktop "All Tools" Mega-Menu Dropdown */}
      {megaMenuOpen && (
        <div
          ref={megaMenuRef}
          className="animate-fade-in hidden lg:block absolute left-0 right-0 top-16 z-50 border-b border-border bg-card/98 shadow-2xl backdrop-blur-lg"
        >
          <div className="mx-auto max-w-7xl px-6 py-6">
            <div className="max-h-[68vh] overflow-y-auto pr-1">
              <div className="grid gap-6 md:grid-cols-3 xl:grid-cols-4">
                {groupedTools.map(({ category, tools }) => {
                  const style = getCategoryStyle(category.slug);
                  return (
                    <div key={category.slug} className="space-y-2">
                      <Link
                        href={`/tools?group=${category.slug}`}
                        onClick={() => setMegaMenuOpen(false)}
                        className="group flex items-center gap-2 px-2 py-1"
                      >
                        <span className={cn("h-2 w-2 rounded-full", style.dotBg)} />
                        <span
                          className={cn(
                            "text-xs font-bold uppercase tracking-wider",
                            style.headerText,
                          )}
                        >
                          {category.name}
                        </span>
                        <span className="text-[10px] font-medium text-muted-foreground">
                          ({tools.length})
                        </span>
                      </Link>
                      <ul className="space-y-0.5">
                        {tools.map((tool) => (
                          <li key={tool.slug}>
                            <Link
                              href={`/tools/${tool.slug}`}
                              onClick={() => setMegaMenuOpen(false)}
                              className="group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-foreground/90 transition-colors hover:bg-secondary hover:text-foreground"
                            >
                              <span
                                className={cn(
                                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors",
                                  style.iconBg,
                                )}
                              >
                                <DynamicToolIcon name={tool.icon} className="h-3.5 w-3.5" />
                              </span>
                              <span className="truncate font-medium">{tool.name}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">Quick access:</span>
                {[
                  { label: "Merge PDF", href: "/tools/merge-pdf" },
                  { label: "Split PDF", href: "/tools/split-pdf" },
                  { label: "Compress PDF", href: "/tools/compress-pdf" },
                  { label: "Edit PDF", href: "/tools/edit-pdf" },
                  { label: "Sign PDF", href: "/tools/sign-pdf" },
                  { label: "PDF to Word", href: "/tools/pdf-to-word" },
                ].map((q) => (
                  <Link
                    key={q.href}
                    href={q.href}
                    onClick={() => setMegaMenuOpen(false)}
                    className="rounded-md bg-secondary px-2 py-1 font-medium text-secondary-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                  >
                    {q.label}
                  </Link>
                ))}
              </div>
              <Button size="sm" variant="outline" asChild>
                <Link href="/tools" onClick={() => setMegaMenuOpen(false)}>
                  Browse All {TOOL_REGISTRY.length} Tools
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="animate-fade-in border-t border-border bg-card px-4 py-4 lg:hidden max-h-[80vh] overflow-y-auto">
          <div className="flex flex-col gap-1">
            <Link
              href="/tools"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-between rounded-lg bg-primary/10 px-3 py-2 text-sm font-semibold text-primary"
            >
              <span className="flex items-center gap-2">
                <LayoutGrid className="h-4 w-4" />
                All {TOOL_REGISTRY.length} Tools Directory
              </span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/workflows"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-between rounded-lg px-3 py-2 text-sm font-semibold text-foreground hover:bg-secondary"
            >
              <span className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                Workflows Builder
              </span>
              <ArrowRight className="h-4 w-4 text-muted-foreground" />
            </Link>

            <div className="my-2 border-t border-border" />
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Popular Tools
            </p>
            <div className="grid grid-cols-2 gap-1">
              {[
                { label: "Merge PDF", href: "/tools/merge-pdf" },
                { label: "Split PDF", href: "/tools/split-pdf" },
                { label: "Compress PDF", href: "/tools/compress-pdf" },
                { label: "Edit PDF", href: "/tools/edit-pdf" },
                { label: "Sign PDF", href: "/tools/sign-pdf" },
                { label: "PDF to Word", href: "/tools/pdf-to-word" },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </div>

            <div className="my-2 border-t border-border" />
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Categories
            </p>
            <div className="grid grid-cols-2 gap-1">
              {TOOL_CATEGORIES.map((cat) => {
                const style = getCategoryStyle(cat.slug);
                return (
                  <Link
                    key={cat.slug}
                    href={`/tools?group=${cat.slug}`}
                    onClick={() => setMobileOpen(false)}
                    className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", style.dotBg)} />
                    <span className="truncate">{cat.name}</span>
                  </Link>
                );
              })}
            </div>
          </div>
          {!isAuthenticated && (
            <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4">
              <Button variant="outline" asChild>
                <a href="/api/auth/login?redirect=/dashboard">Sign In with AngkorGate</a>
              </Button>
              <Button asChild>
                <Link href="/signup" onClick={() => setMobileOpen(false)}>
                  Create Account
                </Link>
              </Button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}

function SiteHeaderFallback() {
  return (
    <header className="sticky top-0 z-40 w-full border-b border-border bg-card/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-6" />
    </header>
  );
}

export function SiteHeader() {
  return (
    <Suspense fallback={<SiteHeaderFallback />}>
      <SiteHeaderInner />
    </Suspense>
  );
}
