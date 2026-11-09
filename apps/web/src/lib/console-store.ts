import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface Operator {
  id: string;
  name: string;
  email: string;
}

interface ConsoleState {
  operator: Operator | null;
  accessToken: string | null;
  refreshToken: string | null;
  hydrated: boolean;
  setHydrated: () => void;
  setSession: (session: { operator: Operator; accessToken: string; refreshToken: string }) => void;
  clear: () => void;
}

/**
 * A separate store, under a separate storage key, from the tenant session.
 *
 * Sharing one would mean signing into the app also carried console state around
 * the browser — and an operator token sitting in the same slot the app reads
 * from is exactly the confusion the two planes exist to prevent.
 */
export const useConsoleStore = create<ConsoleState>()(
  persist(
    (set) => ({
      operator: null,
      accessToken: null,
      refreshToken: null,
      hydrated: false,
      setHydrated: () => set({ hydrated: true }),
      setSession: (session) =>
        set({
          operator: session.operator,
          accessToken: session.accessToken,
          refreshToken: session.refreshToken,
        }),
      clear: () => set({ operator: null, accessToken: null, refreshToken: null }),
    }),
    {
      name: 'orbit-console-session',
      partialize: ({ operator, accessToken, refreshToken }) => ({
        operator,
        accessToken,
        refreshToken,
      }),
      onRehydrateStorage: () => (state) => state?.setHydrated(),
    },
  ),
);
