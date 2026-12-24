/**
 * Dashboard Page — Tri-Pane Resizable Layout
 *
 * Full-screen, IDE-like viewport using react-resizable-panels.
 * Structure:
 *   ┌─────────────────────────────────────────────────────────┐
 *   │ Global Header                                   actions │
 *   ├──────────┬──────────────────────────┬──────────────────┤
 *   │          │ [Tracks][Insights]       │                  │
 *   │ Playlist │ [History][Schedules]     │  AI Assistant    │
 *   │ Sidebar  │                         │  (switched off)  │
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
  CalendarPlus,
  StickyNote,
  PanelBottomClose,
  PanelBottomOpen,
} from "lucide-react";
import { useUIStore, type MiddleTab } from "@/stores/uiStore";

import PlaylistSidebar from "@/components/PlaylistSidebar";
import ActiveTracklist from "@/components/ActiveTracklist";
import InsightsPanel from "@/components/InsightsPanel";
import { InsightsTabDot } from "@/components/insights/SpikeIndicators";
import HistoryPanel from "@/components/HistoryPanel";
import SchedulesPanel from "@/components/SchedulesPanel";
import ChatBotPanel from "@/components/ChatBotPanel";
import NotesPanel from "@/components/NotesPanel";
import { BrandMark } from "@/components/Brand";
import ThemeToggle from "@/components/ThemeToggle";
import UserMenu from "@/components/UserMenu";
import LoginSyncTrigger from "@/components/LoginSyncTrigger";
import SchedulePlacementDialog from "@/components/SchedulePlacementDialog";

// ────────────────────────────────────────────────────────────
// AI Assistant switch
//
// The chat pane on the right is turned OFF for now: the tool itself is being
// finished first, and the assistant gets its scheduling tools in a later pass.
// Nothing was deleted (ChatBotPanel, /api/chat and the ai-chat function are all
// still there). Set this to true to bring the pane back.
// ────────────────────────────────────────────────────────────

const AI_ASSISTANT_ENABLED = false;

// ────────────────────────────────────────────────────────────
// Tab Configuration
// ────────────────────────────────────────────────────────────

const tabs: { id: MiddleTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "dashboard", label: "Tracks", icon: LayoutDashboard },
  { id: "analytics", label: "Insights", icon: BarChart3 },
  { id: "history", label: "History", icon: History },
  { id: "schedules", label: "Schedules", icon: CalendarClock },
];

// ────────────────────────────────────────────────────────────
// Resize Handle Components
// ────────────────────────────────────────────────────────────

function VerticalHandle() {
  return (
    <Separator
      aria-label="Resize panes"
      className="w-[5px] bg-surface hover:bg-accent/20 active:bg-accent/30 transition-colors duration-200 flex items-center justify-center group relative">
      <div className="w-[1.5px] h-10 rounded-full bg-raised group-hover:bg-accent/50 group-active:bg-accent transition-colors" />
    </Separator>
  );
}

function HorizontalHandle() {
  return (
    <Separator
      aria-label="Resize notes"
      className="h-[5px] bg-surface hover:bg-accent/20 active:bg-accent/30 transition-colors duration-200 flex items-center justify-center group">
      <div className="h-[1.5px] w-10 rounded-full bg-raised group-hover:bg-accent/50 group-active:bg-accent transition-colors" />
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
      return <InsightsPanel />;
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
    openScheduleDialog,
  } = useUIStore();

  return (
    <div className="h-screen w-screen flex flex-col bg-background overflow-hidden">
      {/* Invisible: fires a one-time sync after a fresh login (?login=1). */}
      <LoginSyncTrigger />
      {/* Opened from anywhere through uiStore.openScheduleDialog(). */}
      <SchedulePlacementDialog />

      {/* ── Global Header ── */}
      <header className="h-12 flex-shrink-0 border-b border-border flex items-center justify-between px-4 bg-background">
        {/* Left: Logo */}
        <div className="flex items-center gap-2.5">
          <BrandMark size={28} />
          <span className="text-sm font-bold text-foreground tracking-tight">
            Playlisting Tools
          </span>
          <span className="text-[10px] bg-accent/10 text-accent px-1.5 py-0.5 rounded font-medium">
            BETA
          </span>
        </div>

        {/* Right: primary action, then view controls */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={openScheduleDialog}
            className="mr-1.5 flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold px-3 py-1.5 rounded-lg bg-accent text-on-solid hover:bg-accent-hover transition-colors cursor-pointer"
          >
            <CalendarPlus className="w-3.5 h-3.5" />
            Schedule a track
          </button>
          <button
            onClick={toggleBottomPanel}
            aria-pressed={isBottomPanelOpen}
            className={`flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
              isBottomPanelOpen
                ? "bg-accent/10 text-accent hover:bg-accent/15"
                : "text-muted hover:text-foreground hover:bg-raised"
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
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>

      {/* ── Main Tri-Pane Layout ── */}
      <div className="flex-1 overflow-hidden">
        {/* The id differs with and without the chat pane, so sizes remembered
            for three panes are never applied to two. */}
        <Group
          orientation="horizontal"
          id={AI_ASSISTANT_ENABLED ? "main-layout" : "main-layout-no-chat"}
        >
          {/* ──── Left Panel: Playlist Sidebar ──── */}
          <Panel defaultSize="20" minSize="15" maxSize="30">
            <div className="h-full overflow-hidden border-r border-border">
              <PlaylistSidebar />
            </div>
          </Panel>

          <VerticalHandle />

          {/* ──── Middle Panel: Tabs + Content + Notes ──── */}
          <Panel defaultSize={AI_ASSISTANT_ENABLED ? "55" : "80"} minSize="40">
            <Group
              orientation="vertical"
              id="middle-layout"
              key={isBottomPanelOpen ? "open" : "closed"}
            >
              {/* Top: Tab Navigation + Active Window */}
              <Panel defaultSize={isBottomPanelOpen ? "75" : "100"} minSize="50">
                <div className="h-full flex flex-col overflow-hidden">
                  {/* Tab Bar */}
                  <nav
                    aria-label="Playlist views"
                    className="flex-shrink-0 border-b border-border flex items-center px-2 bg-background"
                  >
                    {tabs.map((tab) => {
                      const isActive = activeMiddleTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          onClick={() => setActiveMiddleTab(tab.id)}
                          aria-current={isActive ? "true" : undefined}
                          className={`flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium transition-colors relative -outline-offset-2 cursor-pointer ${
                            isActive
                              ? "text-accent"
                              : "text-muted hover:text-foreground"
                          }`}
                        >
                          <tab.icon className="w-3.5 h-3.5" />
                          {tab.label}
                          {tab.id === "analytics" && <InsightsTabDot />}
                          {/* Active underline */}
                          {isActive && (
                            <div className="absolute bottom-0 left-2 right-2 h-[2px] bg-accent rounded-full" />
                          )}
                        </button>
                      );
                    })}
                  </nav>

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
                    <div className="h-full overflow-hidden border-t border-border">
                      <NotesPanel />
                    </div>
                  </Panel>
                </>
              )}
            </Group>
          </Panel>

          {/* ──── Right Panel: AI Chat (see AI_ASSISTANT_ENABLED) ──── */}
          {AI_ASSISTANT_ENABLED && (
            <>
              <VerticalHandle />
              <Panel defaultSize="25" minSize="20" maxSize="40">
                <div className="h-full overflow-hidden border-l border-border">
                  <ChatBotPanel />
                </div>
              </Panel>
            </>
          )}
        </Group>
      </div>
    </div>
  );
}
