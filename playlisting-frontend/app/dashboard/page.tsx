/**
 * Dashboard Page — Tri-Pane Resizable Layout
 *
 * Full-screen, IDE-like viewport using react-resizable-panels.
 * Structure:
 *   ┌─────────────────────────────────────────────────────────┐
 *   │ Global Header                               [📝 toggle]│
 *   ├──────────┬──────────────────────────┬──────────────────┤
 *   │          │ [Dashboard][Analytics]   │                  │
 *   │ Playlist │ [History]               │  AI Assistant    │
 *   │ Sidebar  │                         │  Chat Panel      │
 *   │          │ Active Content          │                  │
 *   │          ├─────────────────────────┤                  │
 *   │          │ Notes (collapsible)     │                  │
 *   └──────────┴─────────────────────────┴──────────────────┘
 */

"use client";

import {
  Panel,
  Group,
  Separator,
} from "react-resizable-panels";
import {
  LayoutDashboard,
  BarChart3,
  History,
  CalendarClock,
  StickyNote,
  PanelBottomClose,
  PanelBottomOpen,
  Radio,
} from "lucide-react";
import { useUIStore, type MiddleTab } from "@/stores/uiStore";

import PlaylistSidebar from "@/components/PlaylistSidebar";
import ActiveTracklist from "@/components/ActiveTracklist";
import AnalyticsPanel from "@/components/AnalyticsPanel";
import HistoryPanel from "@/components/HistoryPanel";
import SchedulesPanel from "@/components/SchedulesPanel";
import ChatBotPanel from "@/components/ChatBotPanel";
import NotesPanel from "@/components/NotesPanel";
import LoginSyncTrigger from "@/components/LoginSyncTrigger";

// ────────────────────────────────────────────────────────────
// Tab Configuration
// ────────────────────────────────────────────────────────────

const tabs: { id: MiddleTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "dashboard", label: "Tracks", icon: LayoutDashboard },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "history", label: "History", icon: History },
  { id: "schedules", label: "Schedules", icon: CalendarClock },
];

// ────────────────────────────────────────────────────────────
// Resize Handle Components
// ────────────────────────────────────────────────────────────

function VerticalHandle() {
  return (
    <Separator className="w-[5px] bg-zinc-900 hover:bg-emerald-500/20 active:bg-emerald-500/30 transition-colors duration-200 flex items-center justify-center group relative">
      <div className="w-[1.5px] h-10 rounded-full bg-zinc-800 group-hover:bg-emerald-500/50 group-active:bg-emerald-400 transition-colors" />
    </Separator>
  );
}

function HorizontalHandle() {
  return (
    <Separator className="h-[5px] bg-zinc-900 hover:bg-emerald-500/20 active:bg-emerald-500/30 transition-colors duration-200 flex items-center justify-center group">
      <div className="h-[1.5px] w-10 rounded-full bg-zinc-800 group-hover:bg-emerald-500/50 group-active:bg-emerald-400 transition-colors" />
    </Separator>
  );
}

// ────────────────────────────────────────────────────────────
// Active Window Renderer
// ────────────────────────────────────────────────────────────

function ActiveWindowRenderer() {
  const activeMiddleTab = useUIStore((s) => s.activeMiddleTab);

  switch (activeMiddleTab) {
    case "dashboard":
      return <ActiveTracklist />;
    case "analytics":
      return <AnalyticsPanel />;
    case "history":
      return <HistoryPanel />;
    case "schedules":
      return <SchedulesPanel />;
    default:
      return <ActiveTracklist />;
  }
}

// ────────────────────────────────────────────────────────────
// Dashboard Page Component
// ────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const {
    activeMiddleTab,
    setActiveMiddleTab,
    isBottomPanelOpen,
    toggleBottomPanel,
  } = useUIStore();

  return (
    <div className="h-screen w-screen flex flex-col bg-zinc-950 overflow-hidden">
      {/* Invisible: fires a one-time sync after a fresh login (?login=1). */}
      <LoginSyncTrigger />

      {/* ── Global Header ── */}
      <header className="h-12 flex-shrink-0 border-b border-zinc-800/50 flex items-center justify-between px-4 bg-zinc-950">
        {/* Left: Logo */}
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-lg shadow-emerald-500/10">
            <Radio className="w-3.5 h-3.5 text-white" />
          </div>
          <span className="text-sm font-bold text-zinc-200 tracking-tight">
            Playlisting Tools
          </span>
          <span className="text-[10px] bg-emerald-500/10 text-emerald-400 px-1.5 py-0.5 rounded font-medium">
            BETA
          </span>
        </div>

        {/* Right: Notes Toggle */}
        <button
          onClick={toggleBottomPanel}
          className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg transition-all cursor-pointer ${
            isBottomPanelOpen
              ? "bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/15"
              : "text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800"
          }`}
        >
          {isBottomPanelOpen ? (
            <PanelBottomClose className="w-3.5 h-3.5" />
          ) : (
            <PanelBottomOpen className="w-3.5 h-3.5" />
          )}
          <StickyNote className="w-3 h-3" />
          Notes
        </button>
      </header>

      {/* ── Main Tri-Pane Layout ── */}
      <div className="flex-1 overflow-hidden">
        <Group orientation="horizontal" id="main-layout">
          {/* ──── Left Panel: Playlist Sidebar ──── */}
          <Panel defaultSize="20" minSize="15" maxSize="30">
            <div className="h-full overflow-hidden border-r border-zinc-800/50">
              <PlaylistSidebar />
            </div>
          </Panel>

          <VerticalHandle />

          {/* ──── Middle Panel: Tabs + Content + Notes ──── */}
          <Panel defaultSize="55" minSize="40">
            <Group
              orientation="vertical"
              id="middle-layout"
              key={isBottomPanelOpen ? "open" : "closed"}
            >
              {/* Top: Tab Navigation + Active Window */}
              <Panel defaultSize={isBottomPanelOpen ? "75" : "100"} minSize="50">
                <div className="h-full flex flex-col overflow-hidden">
                  {/* Tab Bar */}
                  <div className="flex-shrink-0 border-b border-zinc-800/50 flex items-center px-2 bg-zinc-950">
                    {tabs.map((tab) => {
                      const isActive = activeMiddleTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          onClick={() => setActiveMiddleTab(tab.id)}
                          className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium transition-all relative cursor-pointer ${
                            isActive
                              ? "text-emerald-400"
                              : "text-zinc-500 hover:text-zinc-300"
                          }`}
                        >
                          <tab.icon className="w-3.5 h-3.5" />
                          {tab.label}
                          {/* Active underline */}
                          {isActive && (
                            <div className="absolute bottom-0 left-2 right-2 h-[2px] bg-emerald-500 rounded-full" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Active Window Content */}
                  <div className="flex-1 overflow-y-auto">
                    <ActiveWindowRenderer />
                  </div>
                </div>
              </Panel>

              {/* Bottom: Notes Panel (collapsible) */}
              {isBottomPanelOpen && (
                <>
                  <HorizontalHandle />
                  <Panel defaultSize="25" minSize="15" maxSize="45">
                    <div className="h-full overflow-hidden border-t border-zinc-800/50">
                      <NotesPanel />
                    </div>
                  </Panel>
                </>
              )}
            </Group>
          </Panel>

          <VerticalHandle />

          {/* ──── Right Panel: AI Chat ──── */}
          <Panel defaultSize="25" minSize="20" maxSize="40">
            <div className="h-full overflow-hidden border-l border-zinc-800/50">
              <ChatBotPanel />
            </div>
          </Panel>
        </Group>
      </div>
    </div>
  );
}
