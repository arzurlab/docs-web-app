"use client";

import { create } from "zustand";

export interface ClientUserSummary {
  id: string;
  angkorGateSubject: string;
  email: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  applicationRole: "USER" | "ADMIN" | "SUPER_ADMIN";
  idpRoles: string[];
  storageQuotaBytes: number;
  dailyJobQuota: number;
}

export interface ClientGuestSummary {
  id: string;
  expiresAt: string;
  transferableFilesCount: number;
}

interface SessionState {
  isLoaded: boolean;
  isAuthenticated: boolean;
  user: ClientUserSummary | null;
  guest: ClientGuestSummary | null;
  accountPortalUrl: string;
  favoriteToolSlugs: string[];
  setSession: (payload: {
    isAuthenticated: boolean;
    user: ClientUserSummary | null;
    guest: ClientGuestSummary | null;
    accountPortalUrl: string;
  }) => void;
  setFavoriteToolSlugs: (slugs: string[]) => void;
  toggleFavoriteToolLocal: (slug: string) => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  isLoaded: false,
  isAuthenticated: false,
  user: null,
  guest: null,
  accountPortalUrl: "http://localhost:4000/account",
  favoriteToolSlugs: [],
  setSession: (payload) =>
    set({
      isLoaded: true,
      isAuthenticated: payload.isAuthenticated,
      user: payload.user,
      guest: payload.guest,
      accountPortalUrl: payload.accountPortalUrl,
    }),
  setFavoriteToolSlugs: (slugs) => set({ favoriteToolSlugs: slugs }),
  toggleFavoriteToolLocal: (slug) =>
    set((state) => ({
      favoriteToolSlugs: state.favoriteToolSlugs.includes(slug)
        ? state.favoriteToolSlugs.filter((s) => s !== slug)
        : [...state.favoriteToolSlugs, slug],
    })),
}));
