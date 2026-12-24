/**
 * ChatBotPanel — Right Pane
 *
 * Real AI chat over the `ai-chat` Edge Function (Groq tool-use loop) via the
 * /api/chat proxy. Read tools answer questions; the first WRITE tool
 * (remove_track, M4 Slice 3) comes back as a `pending_action` the user must
 * Confirm — only then does the real M2 removal run (via removeTrack).
 */

"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  User,
  X,
  Zap,
} from "lucide-react";
import { removeTrack } from "@/utils/actions";
import { useUIStore } from "@/stores/uiStore";

/** A write the AI proposed; runs only after the user clicks Confirm. */
interface PendingAction {
  type: "remove_track";
  playlist_id: string;
  track_id: string;
  playlist_name: string;
  track_label: string;
  summary: string;
}

interface Message {
  id: string;
  role: "assistant" | "user";
  content: string;
  /** Set on outcomes; adds a status icon before the text. */
  tone?: "success" | "error";
  /** If set, this message renders as a confirm/cancel card instead of text. */
  pending?: PendingAction;
  /** Once the user has acted on `pending`, the card locks to this outcome. */
  resolved?: "confirmed" | "cancelled";
}

const GREETING: Message = {
  id: "greeting",
  role: "assistant",
  content:
    "Hey! Ask me anything about your playlists — which is growing best, how many songs are in one, when a track was added, what's scheduled. I can also remove a track for you — I'll ask you to confirm before anything actually changes.",
};

let counter = 0;
const newId = () => `m${++counter}-${Date.now()}`;

export default function ChatBotPanel() {
  const [messages, setMessages] = useState<Message[]>([GREETING]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bumpDataVersion = useUIStore((s) => s.bumpDataVersion);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, loading]);

  async function send() {
    const text = input.trim();
    if (!text || loading) return;

    const userMsg: Message = { id: newId(), role: "user", content: text };
    const next = [...messages, userMsg];
    setMessages(next);
    setInput("");
    setLoading(true);

    try {
      // Send the real conversation (drop the UI-only greeting so the model
      // gets a user-first transcript).
      const payload = next
        .filter((m) => m.id !== "greeting")
        .map((m) => ({ role: m.role, text: m.content }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: payload }),
      });
      const data = await res.json().catch(() => ({}));

      // A gated write tool came back — render a confirm card, run nothing yet.
      if (data?.pending_action) {
        const pa = data.pending_action as PendingAction;
        setMessages((m) => [
          ...m,
          { id: newId(), role: "assistant", content: pa.summary, pending: pa },
        ]);
        return;
      }

      const reply =
        data?.reply ??
        (data?.error
          ? `${data.error}${data.details ? ` — ${data.details}` : ""}`
          : "No response.");
      setMessages((m) => [
        ...m,
        {
          id: newId(),
          role: "assistant",
          content: reply,
          tone: data?.reply == null ? "error" : undefined,
        },
      ]);
    } catch (err) {
      setMessages((m) => [
        ...m,
        {
          id: newId(),
          role: "assistant",
          content: err instanceof Error ? err.message : "Request failed",
          tone: "error",
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  /** Run the confirmed write through the real M2 path (removeTrack). */
  async function confirmPending(msgId: string, pa: PendingAction) {
    if (confirming) return;
    setConfirming(true);
    try {
      await removeTrack(pa.playlist_id, pa.track_id); // throws on failure
      setMessages((m) =>
        m
          .map((x) => (x.id === msgId ? { ...x, resolved: "confirmed" as const } : x))
          .concat({
            id: newId(),
            role: "assistant",
            content: `Removed “${pa.track_label}” from “${pa.playlist_name}”.`,
            tone: "success",
          })
      );
      bumpDataVersion(); // refresh the tracklist / history panels
    } catch (err) {
      setMessages((m) =>
        m.concat({
          id: newId(),
          role: "assistant",
          content: `Couldn't remove it — ${err instanceof Error ? err.message : "request failed"}.`,
          tone: "error",
        })
      );
    } finally {
      setConfirming(false);
    }
  }

  function cancelPending(msgId: string) {
    setMessages((m) =>
      m
        .map((x) => (x.id === msgId ? { ...x, resolved: "cancelled" as const } : x))
        .concat({ id: newId(), role: "assistant", content: "Okay, left it as is." })
    );
  }

  return (
    <div className="h-full flex flex-col bg-background">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-accent flex items-center justify-center">
          <Sparkles className="w-4 h-4 text-on-solid" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-foreground">AI Assistant</h2>
          <p className="text-[10px] text-accent flex items-center gap-1">
            <Zap className="w-2.5 h-2.5" />
            Online · Asks before changes (M4)
          </p>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-2.5 ${msg.role === "user" ? "flex-row-reverse" : ""}`}
          >
            <div
              className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 ${
                msg.role === "assistant" ? "bg-accent/15" : "bg-raised-hover"
              }`}
            >
              {msg.role === "assistant" ? (
                <Bot className="w-3.5 h-3.5 text-accent" />
              ) : (
                <User className="w-3.5 h-3.5 text-muted" />
              )}
            </div>

            <div
              className={`max-w-[85%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
                msg.role === "assistant"
                  ? "bg-surface text-foreground rounded-tl-md border border-border"
                  : "bg-accent/15 text-foreground rounded-tr-md border border-accent/20"
              }`}
            >
              {msg.pending ? (
                <div className="space-y-2.5">
                  <div className="flex items-start gap-2">
                    <Trash2 className="w-4 h-4 text-danger flex-shrink-0 mt-0.5" />
                    <p className="whitespace-pre-wrap text-foreground">{msg.content}</p>
                  </div>
                  {msg.resolved ? (
                    <p className="text-xs text-muted">
                      {msg.resolved === "confirmed" ? "Confirmed." : "Cancelled."}
                    </p>
                  ) : (
                    <div className="flex gap-2">
                      <button
                        onClick={() => confirmPending(msg.id, msg.pending!)}
                        disabled={confirming}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-danger hover:bg-danger/90 text-on-solid text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
                      >
                        {confirming ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        Confirm
                      </button>
                      <button
                        onClick={() => cancelPending(msg.id)}
                        disabled={confirming}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-raised hover:bg-raised-hover text-foreground text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <X className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              ) : msg.tone ? (
                <div className="flex items-start gap-2">
                  {msg.tone === "error" ? (
                    <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-success flex-shrink-0 mt-0.5" />
                  )}
                  <p className="min-w-0 whitespace-pre-wrap">{msg.content}</p>
                </div>
              ) : (
                <p className="whitespace-pre-wrap">{msg.content}</p>
              )}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex gap-2.5">
            <div className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 bg-accent/15">
              <Bot className="w-3.5 h-3.5 text-accent" />
            </div>
            <div className="px-3.5 py-2.5 rounded-2xl rounded-tl-md bg-surface border border-border text-muted flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span className="text-xs">Thinking…</span>
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <div className="p-3 border-t border-border">
        <div className="flex items-center gap-2 bg-surface border border-border-strong rounded-xl px-3 py-1 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent transition-colors">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") send();
            }}
            disabled={loading}
            aria-label="Message the AI assistant"
            placeholder="Ask about your playlists..."
            className="flex-1 bg-transparent text-sm text-foreground placeholder:text-muted py-2 focus:outline-none disabled:opacity-60"
          />
          <button
            onClick={send}
            disabled={loading || !input.trim()}
            aria-label="Send message"
            className="p-2 rounded-lg hover:bg-accent/10 transition-colors group cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <Send className="w-4 h-4 text-muted group-hover:text-accent transition-colors" />
          </button>
        </div>
        <p className="text-[10px] text-muted mt-1.5 text-center">
          Answers questions & can remove tracks — always confirms first.
        </p>
      </div>
    </div>
  );
}
