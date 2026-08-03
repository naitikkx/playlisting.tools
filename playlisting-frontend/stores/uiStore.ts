/**
 * Global UI Store — Zustand
 *
 * Manages dashboard-wide state so the AI assistant can programmatically
 * control the UI (e.g., switch tabs, select playlists).
 */

import { create } from "zustand";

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

  /** Actions */
  setActivePlaylistId: (id: string | null) => void;
  setActiveMiddleTab: (tab: MiddleTab) => void;
  toggleBottomPanel: () => void;
  bumpDataVersion: () => void;
}

export const useUIStore = create<UIState>((set) => ({
  activePlaylistId: null,
  activeMiddleTab: "dashboard",
  isBottomPanelOpen: true,
  dataVersion: 0,

  setActivePlaylistId: (id) => set({ activePlaylistId: id }),
  setActiveMiddleTab: (tab) => set({ activeMiddleTab: tab }),
  toggleBottomPanel: () =>
    set((state) => ({ isBottomPanelOpen: !state.isBottomPanelOpen })),
  bumpDataVersion: () =>
    set((state) => ({ dataVersion: state.dataVersion + 1 })),
}));
