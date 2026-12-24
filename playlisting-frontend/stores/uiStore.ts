/**
 * Global UI Store — Zustand
 *
 * Manages dashboard-wide state so the AI assistant can programmatically
 * control the UI (e.g., switch tabs, select playlists).
 */

import { create } from "zustand";
import { applyTheme, DEFAULT_THEME, readTheme, type Theme } from "@/utils/theme";

export type MiddleTab = "dashboard" | "analytics" | "history" | "schedules";

interface UIState {
  /** The Spotify playlist ID currently being viewed. */
  activePlaylistId: string | null;

  /** Which tab is active in the middle pane. */
  activeMiddleTab: MiddleTab;

  /** Whether the bottom notes/scratchpad panel is visible. */
  isBottomPanelOpen: boolean;

  /**
   * Monotonic counter bumped whenever underlying data changes (e.g. after a
   * sync). Data-fetching effects include it in their deps to re-fetch on change.
   */
  dataVersion: number;

  /** Color theme. Change it through setTheme so the page and storage follow. */
  theme: Theme;

  /** Whether the "Schedule a track" dialog is open. */
  isScheduleDialogOpen: boolean;

  /** Actions */
  setActivePlaylistId: (id: string | null) => void;
  setActiveMiddleTab: (tab: MiddleTab) => void;
  toggleBottomPanel: () => void;
  bumpDataVersion: () => void;
  setTheme: (theme: Theme) => void;
  openScheduleDialog: () => void;
  closeScheduleDialog: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  activePlaylistId: null,
  activeMiddleTab: "dashboard",
  isBottomPanelOpen: true,
  dataVersion: 0,
  theme: DEFAULT_THEME,
  isScheduleDialogOpen: false,

  setActivePlaylistId: (id) => set({ activePlaylistId: id }),
  setActiveMiddleTab: (tab) => set({ activeMiddleTab: tab }),
  toggleBottomPanel: () =>
    set((state) => ({ isBottomPanelOpen: !state.isBottomPanelOpen })),
  bumpDataVersion: () =>
    set((state) => ({ dataVersion: state.dataVersion + 1 })),
  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
  },
  openScheduleDialog: () => set({ isScheduleDialogOpen: true }),
  closeScheduleDialog: () => set({ isScheduleDialogOpen: false }),
}));

// Pick up the theme the pre-paint script applied. Done after creation, not in
// the initial state: React hydrates from the initial state, which must match
// the server's "dark", and then re-renders with this value.
if (typeof window !== "undefined") {
  useUIStore.setState({ theme: readTheme() });
}
