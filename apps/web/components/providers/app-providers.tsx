"use client";

import React, { useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";
import { useSessionStore } from "@/hooks/use-session-store";

function SessionBootstrapper() {
  const setSession = useSessionStore((s) => s.setSession);
  const setFavoriteToolSlugs = useSessionStore((s) => s.setFavoriteToolSlugs);

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      try {
        const res = await fetch("/api/auth/session", { credentials: "include" });
        const json = await res.json();
        if (mounted && json?.ok) {
          setSession(json.data);
          if (json.data.isAuthenticated) {
            const favRes = await fetch("/api/favorites", { credentials: "include" });
            const favJson = await favRes.json();
            if (mounted && favJson?.ok) {
              setFavoriteToolSlugs(favJson.data.favoriteToolSlugs ?? []);
            }
          } else {
            // Initialize anonymous guest session cookie silently
            await fetch("/api/guest/session", { method: "POST", credentials: "include" }).catch(
              () => undefined,
            );
          }
        }
      } catch {
        if (mounted) {
          setSession({
            isAuthenticated: false,
            user: null,
            guest: null,
            accountPortalUrl: "http://localhost:4000/account",
          });
        }
      }
    }
    bootstrap();
    return () => {
      mounted = false;
    };
  }, [setFavoriteToolSlugs, setSession]);

  return null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 20_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <SessionBootstrapper />
        {children}
        <Toaster richColors position="bottom-right" />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
