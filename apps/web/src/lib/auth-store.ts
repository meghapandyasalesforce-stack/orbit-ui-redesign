import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AuthResponse, SessionUser } from './types';

interface AuthState {
  user: SessionUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  /**
   * Persisted state loads after the first render. Without this flag every hard
   * refresh looks like a logged-out user for one tick and bounces to /login.
   */
  hydrated: boolean;
  setHydrated: () => void;
  setSession: (session: AuthResponse) => void;
  setUser: (user: SessionUser) => void;
  clear: () => void;
  can: (permission: string) => boolean;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      user: null,
      accessToken: null,
      refreshToken: null,
      hydrated: false,
      setHydrated: () => set({ hydrated: true }),
      setSession: (session) =>
        set({
          user: session.user,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
        }),
      setUser: (user) => set({ user }),
      clear: () => set({ user: null, accessToken: null, refreshToken: null }),
      can: (permission) => get().user?.permissions.includes(permission) ?? false,
    }),
    {
      name: 'orbit-auth',
      partialize: ({ user, accessToken, refreshToken }) => ({ user, accessToken, refreshToken }),
      onRehydrateStorage: () => (state) => state?.setHydrated(),
    },
  ),
);
