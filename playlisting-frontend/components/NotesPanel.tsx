/**
 * NotesPanel — Bottom Pane (Collapsible)
 *
 * Horizontal scrolling list of sticky notes for the curator's scratchpad.
 * Toggle visibility via the header button (stored in uiStore).
 */

"use client";

import { Plus, StickyNote } from "lucide-react";

const mockNotes = [
  {
    id: "n1",
    title: "Playlist Strategy",
    content: "Focus on lo-fi and ambient tracks for Midnight Chill. Remove anything over 120 BPM.",
    color: "from-amber-500/20 to-yellow-500/10 border-amber-500/30",
    textColor: "text-amber-200",
    updatedAt: "Today",
  },
  {
    id: "n2",
    title: "Remove Queue",
    content: "Paper Moon (30d), Digital Rain (60d), Static Noise (already done ✓)",
    color: "from-rose-500/20 to-pink-500/10 border-rose-500/30",
    textColor: "text-rose-200",
    updatedAt: "Yesterday",
  },
  {
    id: "n3",
    title: "Artists to Watch",
    content: "Coastal, Luna Bay, Prism Theory — check for new releases weekly",
    color: "from-emerald-500/20 to-teal-500/10 border-emerald-500/30",
    textColor: "text-emerald-200",
    updatedAt: "Jul 8",
  },
  {
    id: "n4",
    title: "Summer Vibes Refresh",
    content: "Need 10 new upbeat tracks by end of July. Check Discover Weekly and Release Radar.",
    color: "from-blue-500/20 to-sky-500/10 border-blue-500/30",
    textColor: "text-blue-200",
    updatedAt: "Jul 6",
  },
  {
    id: "n5",
    title: "Collab Notes",
    content: "DM @indiesounds about cross-promotion. Their audience overlaps with Indie Underground.",
    color: "from-violet-500/20 to-purple-500/10 border-violet-500/30",
    textColor: "text-violet-200",
    updatedAt: "Jul 3",
  },
];

export default function NotesPanel() {
  return (
    <div className="h-full flex flex-col bg-zinc-950">
      {/* Header bar */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-zinc-800/50">
        <h3 className="text-xs font-semibold text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
          <StickyNote className="w-3.5 h-3.5" />
          Curator Notes
        </h3>
        <button className="flex items-center gap-1 text-[11px] text-zinc-500 hover:text-emerald-400 transition-colors px-2 py-1 rounded-md hover:bg-emerald-500/10 cursor-pointer">
          <Plus className="w-3 h-3" />
          Add Note
        </button>
      </div>

      {/* Horizontal scrolling notes */}
      <div className="flex-1 overflow-x-auto overflow-y-hidden">
        <div className="flex gap-3 p-3 h-full min-w-max">
          {mockNotes.map((note) => (
            <div
              key={note.id}
              className={`w-52 h-full flex-shrink-0 bg-gradient-to-b ${note.color} border rounded-xl p-3.5 flex flex-col cursor-pointer hover:scale-[1.02] transition-transform`}
            >
              <h4 className={`text-sm font-semibold ${note.textColor} mb-1.5`}>
                {note.title}
              </h4>
              <p className="text-xs text-zinc-400 leading-relaxed flex-1 line-clamp-3">
                {note.content}
              </p>
              <p className="text-[10px] text-zinc-600 mt-2">{note.updatedAt}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
