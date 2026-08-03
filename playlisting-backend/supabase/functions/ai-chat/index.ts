/**
 * Edge Function: ai-chat  (M4 Slice 1 read-only + Slice 3 confirmation gate, GROQ)
 *
 * A manual tool-use loop over Groq (OpenAI-compatible API, Llama models). The
 * model can call the READ tools (which return small COMPUTED results — the DB
 * does the filtering/math — to keep tokens tiny) and the GATED write tools.
 *
 * GATED write tools NEVER execute here. When the model calls one, we verify the
 * request in code (ownership, the track is really in the playlist) and return a
 * `pending_action` describing what WOULD happen, then halt the loop. The UI asks
 * the human to confirm; only then does the real M2 primitive run (deterministic
 * code, not model output). A bad id returns an `error` tool result instead, so
 * the model can self-correct and the loop continues. This is the "guardrails
 * live in CODE, not the prompt" rule — the model deciding to call a write tool
 * is never what authorizes the write; a human Confirm click is.
 *
 * Body: { user_id, messages: [{ role: "user"|"assistant", text }] }
 * Secrets: GROQ_API_KEY  (optional GROQ_MODEL)   Auto: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

// Swap models without a code redeploy: `supabase secrets set GROQ_MODEL=...`
const MODEL = Deno.env.get("GROQ_MODEL") ?? "llama-3.3-70b-versatile";
// deno-lint-ignore no-explicit-any
type Args = Record<string, any>;

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function isOwned(sb: SupabaseClient, userId: string, playlistId: string) {
  const { data } = await sb
    .from("playlists")
    .select("id")
    .eq("id", playlistId)
    .eq("user_id", userId)
    .maybeSingle();
  return !!data;
}

const cutoffDate = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

// ────────────────────────────────────────────────────────────
// Tool implementations (READ-ONLY, always scoped by userId)
// ────────────────────────────────────────────────────────────
async function listPlaylistsOverview(sb: SupabaseClient, userId: string, a: Args) {
  const limit = Math.min(a.limit ?? 50, 100);
  const { data: pls } = await sb
    .from("playlists")
    .select("id, name, follower_count, playlist_tracks(count)")
    .eq("user_id", userId);
  const playlists = pls ?? [];
  const ids = playlists.map((p) => p.id);
  const stats = new Map<string, { first: number; last: number }>();
  if (ids.length) {
    const { data } = await sb
      .from("playlist_stats")
      .select("playlist_id, follower_count")
      .in("playlist_id", ids)
      .gte("captured_on", cutoffDate(30))
      .order("captured_on", { ascending: true });
    for (const s of data ?? []) {
      const e = stats.get(s.playlist_id) ?? { first: s.follower_count, last: s.follower_count };
      e.last = s.follower_count;
      stats.set(s.playlist_id, e);
    }
  }
  let rows = playlists.map((p) => {
    const st = stats.get(p.id);
    const change = st ? st.last - st.first : null;
    return {
      playlist_id: p.id,
      name: p.name,
      follower_count: p.follower_count,
      // deno-lint-ignore no-explicit-any
      track_count: (p.playlist_tracks as any)?.[0]?.count ?? 0,
      follower_change_30d: change,
      change_pct_30d: st && st.first ? +(((change ?? 0) / st.first) * 100).toFixed(1) : null,
    };
  });
  const key = ({ growth: "follower_change_30d", followers: "follower_count", tracks: "track_count" } as Record<string, string>)[a.sort_by ?? "growth"] ?? "follower_change_30d";
  rows = rows.sort((x, y) => ((y as Args)[key] ?? -Infinity) - ((x as Args)[key] ?? -Infinity));
  return { playlists: rows.slice(0, limit) };
}

async function getPlaylistSummary(sb: SupabaseClient, userId: string, a: Args) {
  const pid = a.playlist_id;
  if (!pid || !(await isOwned(sb, userId, pid))) return { error: "playlist not found" };
  const { data: pl } = await sb
    .from("playlists")
    .select("name, follower_count, playlist_tracks(count)")
    .eq("id", pid)
    .single();
  const { data: s } = await sb
    .from("playlist_stats")
    .select("follower_count")
    .eq("playlist_id", pid)
    .gte("captured_on", cutoffDate(30))
    .order("captured_on", { ascending: true });
  let change = null, pct = null;
  if (s && s.length) {
    change = s[s.length - 1].follower_count - s[0].follower_count;
    pct = s[0].follower_count ? +((change / s[0].follower_count) * 100).toFixed(1) : null;
  }
  const { count: pending } = await sb
    .from("scheduled_tasks")
    .select("id", { count: "exact", head: true })
    .eq("playlist_id", pid)
    .eq("status", "pending");
  const { data: hist } = await sb
    .from("track_history")
    .select("action, acted_at, tracks(title, artist_name)")
    .eq("playlist_id", pid)
    .order("acted_at", { ascending: false })
    .limit(5);
  return {
    name: pl?.name,
    follower_count: pl?.follower_count,
    // deno-lint-ignore no-explicit-any
    track_count: (pl?.playlist_tracks as any)?.[0]?.count ?? 0,
    change_30d: change,
    change_pct_30d: pct,
    pending_tasks: pending ?? 0,
    // deno-lint-ignore no-explicit-any
    recent_activity: (hist ?? []).map((h: any) => ({
      action: h.action, when: h.acted_at, title: h.tracks?.title, artist: h.tracks?.artist_name,
    })),
  };
}

async function getFollowerStats(sb: SupabaseClient, userId: string, a: Args) {
  const pid = a.playlist_id;
  if (!pid || !(await isOwned(sb, userId, pid))) return { error: "playlist not found" };
  const days = ({ "7d": 7, "30d": 30, "90d": 90, all: 3650 } as Record<string, number>)[a.period ?? "30d"] ?? 30;
  const { data } = await sb
    .from("playlist_stats")
    .select("captured_on, follower_count")
    .eq("playlist_id", pid)
    .gte("captured_on", cutoffDate(days))
    .order("captured_on", { ascending: true });
  const s = data ?? [];
  if (!s.length) return { note: "no follower snapshots yet in this period" };
  const current = s[s.length - 1].follower_count;
  const changeAbs = current - s[0].follower_count;
  const series: { date: string; gain: number }[] = [];
  let best: { date: string; gain: number } | null = null;
  for (let i = 1; i < s.length; i++) {
    const gain = s[i].follower_count - s[i - 1].follower_count;
    series.push({ date: s[i].captured_on, gain });
    if (!best || gain > best.gain) best = { date: s[i].captured_on, gain };
  }
  return {
    current,
    change_abs: changeAbs,
    change_pct: s[0].follower_count ? +((changeAbs / s[0].follower_count) * 100).toFixed(1) : null,
    avg_per_day: series.length ? +(changeAbs / series.length).toFixed(1) : null,
    best_day: best,
    series,
  };
}

async function getPlaylistTracks(sb: SupabaseClient, userId: string, a: Args) {
  const pid = a.playlist_id;
  if (!pid || !(await isOwned(sb, userId, pid))) return { error: "playlist not found" };
  const limit = Math.min(a.limit ?? 50, 100);
  const offset = a.offset ?? 0;
  const { data, count } = await sb
    .from("playlist_tracks")
    .select("position, added_at, tracks(title, artist_name)", { count: "exact" })
    .eq("playlist_id", pid)
    .order("position", { ascending: true })
    .range(offset, offset + limit - 1);
  return {
    total: count ?? 0,
    offset,
    // deno-lint-ignore no-explicit-any
    tracks: (data ?? []).map((r: any) => ({
      position: r.position, title: r.tracks?.title, artist: r.tracks?.artist_name, added_at: r.added_at,
    })),
  };
}

async function findTrackInPlaylists(sb: SupabaseClient, userId: string, a: Args) {
  const q = (a.query ?? "").trim();
  if (!q) return { error: "missing query" };
  // deno-lint-ignore no-explicit-any
  let matched: any[] = [];
  const { data: byId } = await sb.from("tracks").select("id, title, artist_name").eq("id", q).maybeSingle();
  if (byId) matched = [byId];
  else {
    const { data } = await sb.from("tracks").select("id, title, artist_name").ilike("title", `%${q}%`).limit(5);
    matched = data ?? [];
  }
  const ids = matched.map((t) => t.id);
  if (!ids.length) return { matches: [] };
  const { data: pt } = await sb
    .from("playlist_tracks")
    .select("track_id, added_at, playlists!inner(id, name, user_id)")
    .in("track_id", ids)
    .eq("playlists.user_id", userId);
  const { data: tasks } = await sb
    .from("scheduled_tasks")
    .select("track_id, playlist_id, scheduled_for")
    .eq("user_id", userId)
    .eq("action_type", "remove")
    .eq("status", "pending")
    .in("track_id", ids);
  const byTrack = new Map<string, Args[]>();
  for (const row of pt ?? []) {
    // deno-lint-ignore no-explicit-any
    const pl = (row as any).playlists;
    const sched = (tasks ?? []).find((t) => t.track_id === row.track_id && t.playlist_id === pl?.id)?.scheduled_for ?? null;
    const arr = byTrack.get(row.track_id) ?? [];
    // Include playlist_id + track_id so the model can pass exact ids to
    // remove_track without cross-referencing another tool (or guessing).
    arr.push({ playlist_id: pl?.id, playlist: pl?.name, added_at: row.added_at, scheduled_removal: sched });
    byTrack.set(row.track_id, arr);
  }
  return {
    matches: matched.map((t) => ({
      track: { track_id: t.id, title: t.title, artist: t.artist_name },
      in_playlists: byTrack.get(t.id) ?? [],
    })),
  };
}

async function findTracksInPlaylists(sb: SupabaseClient, userId: string, a: Args) {
  const queries = (a.queries ?? []).slice(0, 25);
  const results = [];
  for (const q of queries) {
    const r = await findTrackInPlaylists(sb, userId, { query: q });
    results.push({ query: q, matches: r.matches ?? [] });
  }
  return { results };
}

async function listScheduledTasks(sb: SupabaseClient, userId: string, a: Args) {
  let query = sb
    .from("scheduled_tasks")
    .select("id, action_type, scheduled_for, status, playlists(name), tracks(title, artist_name)")
    .eq("user_id", userId);
  if (a.playlist_id) query = query.eq("playlist_id", a.playlist_id);
  if (a.status) query = query.eq("status", a.status);
  const { data } = await query.order("scheduled_for", { ascending: true }).limit(100);
  return {
    // deno-lint-ignore no-explicit-any
    tasks: (data ?? []).map((t: any) => ({
      task_id: t.id, playlist: t.playlists?.name, action: t.action_type,
      track: t.tracks?.title, artist: t.tracks?.artist_name,
      scheduled_for: t.scheduled_for, status: t.status,
    })),
  };
}

async function getTrackHistory(sb: SupabaseClient, userId: string, a: Args) {
  const pid = a.playlist_id;
  if (!pid || !(await isOwned(sb, userId, pid))) return { error: "playlist not found" };
  let query = sb
    .from("track_history")
    .select("action, acted_at, tracks(title, artist_name)")
    .eq("playlist_id", pid);
  if (a.action) query = query.eq("action", a.action);
  const { data } = await query.order("acted_at", { ascending: false }).limit(Math.min(a.limit ?? 20, 100));
  return {
    // deno-lint-ignore no-explicit-any
    history: (data ?? []).map((h: any) => ({
      action: h.action, when: h.acted_at, title: h.tracks?.title, artist: h.tracks?.artist_name,
    })),
  };
}

// Compact JSON-schema helpers for tool parameter declarations (used by both the
// gated write tools below and the read tools further down).
const S = (description: string) => ({ type: "string", description });
const I = (description: string) => ({ type: "integer", description });

// ────────────────────────────────────────────────────────────
// Gated write tools (Slice 3): DON'T execute — build a pending_action.
// A gate returns either { error } (fed back to the model to self-correct)
// or { __pending } (the loop halts and hands it to the UI for confirmation).
// All labels are looked up here in CODE so the confirmation card shows the
// real playlist/track, never the model's (possibly wrong) claim.
// ────────────────────────────────────────────────────────────
type Gate = (sb: SupabaseClient, userId: string, a: Args) => Promise<Args>;

const trackLabel = (t: { title?: string; artist_name?: string } | null, fallback: string) =>
  t?.title ? `${t.title}${t.artist_name ? ` — ${t.artist_name}` : ""}` : fallback;

async function gateRemoveTrack(sb: SupabaseClient, userId: string, a: Args): Promise<Args> {
  const pid = a.playlist_id, tid = a.track_id;
  if (!pid || !tid) return { error: "remove_track needs both playlist_id and track_id — resolve them with the read tools first." };
  // Distinguish "no such id" from "owned by someone else" — collapsing both into
  // one "not owned" message previously made the model wrongly tell the user they
  // don't own their own playlist (it had actually passed a bad/guessed id).
  const { data: pl } = await sb
    .from("playlists")
    .select("name, user_id")
    .eq("id", pid)
    .maybeSingle();
  if (!pl) return { error: `No playlist has id "${pid}". Use the exact playlist_id from list_playlists_overview or find_track_in_playlists — never the playlist name.` };
  if (pl.user_id !== userId) return { error: "That playlist is owned by someone else, so it can't be edited." };
  const { data: row } = await sb
    .from("playlist_tracks")
    .select("track_id, tracks(title, artist_name)")
    .eq("playlist_id", pid)
    .eq("track_id", tid)
    .maybeSingle();
  if (!row) return { error: "That track isn't in that playlist — double-check with find_track_in_playlists." };
  // deno-lint-ignore no-explicit-any
  const label = trackLabel((row as any).tracks, tid);
  const plName = pl.name ?? "the playlist";
  return {
    __pending: {
      type: "remove_track",
      playlist_id: pid,
      track_id: tid,
      playlist_name: plName,
      track_label: label,
      summary: `Remove “${label}” from “${plName}”?`,
    },
  };
}

const GATES: { decl: Args; gate: Gate }[] = [
  {
    gate: gateRemoveTrack,
    decl: {
      name: "remove_track",
      description:
        "Remove ONE track from a playlist the user OWNS. Does NOT run immediately — it asks the user to confirm first. playlist_id and track_id MUST be exact ids copied from a previous tool result (find_track_in_playlists returns both; list_playlists_overview returns playlist_id). NEVER pass a playlist or song NAME here, and never guess an id.",
      parameters: {
        type: "object",
        properties: { playlist_id: S("the owned playlist's id"), track_id: S("the track id to remove") },
        required: ["playlist_id", "track_id"],
      },
    },
  },
];
const GATE_REGISTRY: Record<string, Gate> = Object.fromEntries(GATES.map((g) => [g.decl.name, g.gate]));

// ────────────────────────────────────────────────────────────
// Tool registry + OpenAI/Groq function declarations
// ────────────────────────────────────────────────────────────
type Handler = (sb: SupabaseClient, userId: string, a: Args) => Promise<unknown>;

const TOOLS: { decl: Args; handler: Handler }[] = [
  {
    handler: listPlaylistsOverview,
    decl: {
      name: "list_playlists_overview",
      description: "List the user's playlists with follower count, track count, and 30-day follower growth. Use to answer 'which playlist is growing best' and to resolve a playlist name to its id.",
      parameters: { type: "object", properties: { sort_by: S("growth | followers | tracks"), limit: I("max rows") } },
    },
  },
  {
    handler: getPlaylistSummary,
    decl: {
      name: "get_playlist_summary",
      description: "A compact computed digest of one playlist: follower count, track count, 30d change, pending task count, and last 5 add/remove events.",
      parameters: { type: "object", properties: { playlist_id: S("the playlist id") }, required: ["playlist_id"] },
    },
  },
  {
    handler: getFollowerStats,
    decl: {
      name: "get_follower_stats",
      description: "Follower growth for one playlist over a period: current, absolute + % change, avg/day, best day, and a per-day gain series.",
      parameters: { type: "object", properties: { playlist_id: S("the playlist id"), period: S("7d | 30d | 90d | all") }, required: ["playlist_id"] },
    },
  },
  {
    handler: getPlaylistTracks,
    decl: {
      name: "get_playlist_tracks",
      description: "The tracklist of one playlist (paginated). Only call when the user wants the actual songs.",
      parameters: { type: "object", properties: { playlist_id: S("the playlist id"), limit: I("page size, max 100"), offset: I("start index") }, required: ["playlist_id"] },
    },
  },
  {
    handler: findTrackInPlaylists,
    decl: {
      name: "find_track_in_playlists",
      description: "Find which of the user's playlists contain a track (by name or id). Returns the track_id and, for each playlist, its playlist_id + name, when it was added, and any pending scheduled removal. Use the returned ids verbatim for remove_track.",
      parameters: { type: "object", properties: { query: S("song name or track id") }, required: ["query"] },
    },
  },
  {
    handler: findTracksInPlaylists,
    decl: {
      name: "find_tracks_in_playlists",
      description: "Batch version of find_track_in_playlists — pass a list of song names/ids at once.",
      parameters: { type: "object", properties: { queries: { type: "array", items: { type: "string" }, description: "song names or ids" } }, required: ["queries"] },
    },
  },
  {
    handler: listScheduledTasks,
    decl: {
      name: "list_scheduled_tasks",
      description: "List scheduled tasks (future removals/adds). Filter by playlist_id and/or status (pending|completed|failed).",
      parameters: { type: "object", properties: { playlist_id: S("optional playlist filter"), status: S("pending | completed | failed") } },
    },
  },
  {
    handler: getTrackHistory,
    decl: {
      name: "get_track_history",
      description: "Add/remove history for one playlist (newest first). Optional action filter (added|removed).",
      parameters: { type: "object", properties: { playlist_id: S("the playlist id"), action: S("added | removed"), limit: I("max rows") }, required: ["playlist_id"] },
    },
  },
];

const REGISTRY: Record<string, Handler> = Object.fromEntries(TOOLS.map((t) => [t.decl.name, t.handler]));
const GROQ_TOOLS = [
  ...TOOLS.map((t) => ({ type: "function", function: t.decl })),
  ...GATES.map((g) => ({ type: "function", function: g.decl })),
];

const SYSTEM_PROMPT = `You are the assistant inside "Playlisting Tools", a Spotify playlist manager for curators.
Answer the user's questions about THEIR playlists by calling the provided tools.
NEVER invent numbers, names, dates, or track lists — always get them from a tool.
Be concise and concrete. For questions spanning multiple playlists, use the cross-playlist tools.

You can also REMOVE a track (remove_track). To do it: call find_track_in_playlists with the song
name — it returns the track_id and, for each playlist, that playlist's playlist_id. Pick the
playlist the user meant and call remove_track with those EXACT ids (copy them verbatim; never pass
a name, never invent an id). remove_track does not delete anything itself: it asks the user to
confirm first, and the app runs the removal only after they click Confirm — so just call it with
the ids and do not also ask "are you sure?" in text.
You cannot yet add tracks, shuffle, or schedule — if asked for those, say they're coming soon.`;

// ────────────────────────────────────────────────────────────
// Groq call + manual tool-use loop
// ────────────────────────────────────────────────────────────

/** Thrown when Groq's free-tier rate limit can't be worked around in time. */
class RateLimitError extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * How long to wait before retrying a 429. Groq sends a `retry-after` header
 * (seconds) and also embeds "try again in 16.6s" in the body — prefer the
 * header, fall back to the body, cap so we never stall the request too long.
 */
function retryDelayMs(res: Response, body: string): number {
  const header = parseFloat(res.headers.get("retry-after") ?? "");
  const fromBody = parseFloat(body.match(/try again in ([\d.]+)s/i)?.[1] ?? "");
  const secs = !isNaN(header) ? header : !isNaN(fromBody) ? fromBody : 8;
  return Math.min(secs * 1000 + 500, 22_000); // small buffer; hard cap ~22s
}

/**
 * One Groq chat-completions call. On a 429 (free-tier tokens-per-minute limit)
 * we back off for the interval Groq asks for and retry, since a single loop can
 * make several calls and briefly exceed 12k TPM. Retries are bounded; if it
 * still fails we surface a friendly RateLimitError instead of a raw 429.
 */
async function callGroq(apiKey: string, messages: Args[], withTools = true) {
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODEL,
        messages,
        // Final "wrap-up" call passes withTools=false so the model MUST answer in
        // text (it can't keep calling tools) — omitting tools also saves tokens.
        ...(withTools ? { tools: GROQ_TOOLS, tool_choice: "auto" } : {}),
        temperature: 0.2,
      }),
    });
    if (res.ok) return await res.json();

    const body = await res.text();
    if (res.status === 429) {
      if (attempt < MAX_ATTEMPTS) {
        await sleep(retryDelayMs(res, body));
        continue;
      }
      throw new RateLimitError(
        "The free AI tier is rate-limited right now — give it ~30s and try again."
      );
    }
    throw new Error(`Groq ${res.status}: ${body}`);
  }
}

Deno.serve(async (req) => {
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return reply({ error: "Missing authorization" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const groqKey = Deno.env.get("GROQ_API_KEY");
    if (!groqKey) return reply({ error: "GROQ_API_KEY not set" }, 500);
    const sb = createClient(supabaseUrl, serviceKey);

    const body = await req.json().catch(() => ({}));
    const userId: string = body.user_id;
    const incoming: { role: string; text: string }[] = body.messages;
    if (!userId || !Array.isArray(incoming) || !incoming.length) {
      return reply({ error: "Missing user_id or messages" }, 400);
    }

    const messages: Args[] = [
      { role: "system", content: SYSTEM_PROMPT },
      ...incoming.map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.text,
      })),
    ];

    const MAX_STEPS = 8;
    let tokIn = 0, tokOut = 0;
    for (let step = 0; step < MAX_STEPS; step++) {
      const json = await callGroq(groqKey, messages);
      const u = json.usage ?? {};
      tokIn += u.prompt_tokens ?? 0;
      tokOut += u.completion_tokens ?? 0;

      const msg = json.choices?.[0]?.message;
      const toolCalls: Args[] = msg?.tool_calls ?? [];

      if (toolCalls.length) {
        messages.push(msg); // assistant turn carrying the tool_calls
        for (const tc of toolCalls) {
          const name = tc.function?.name;
          let args: Args = {};
          try {
            args = JSON.parse(tc.function?.arguments ?? "{}");
          } catch { /* leave args empty */ }
          // Trace the tool sequence so we can debug non-convergence in the logs.
          console.log(`step ${step} tool → ${name} ${JSON.stringify(args)}`);

          // Gated write tool: verify in code, then either halt with a
          // pending_action (human must confirm) or feed back an error to fix.
          const gate = GATE_REGISTRY[name];
          if (gate) {
            let gated: Args;
            try {
              gated = await gate(sb, userId, args);
            } catch (e) {
              gated = { error: e instanceof Error ? e.message : String(e) };
            }
            if (gated.__pending) {
              await logTokens(sb, userId, tokIn, tokOut);
              return reply({ pending_action: gated.__pending, tokens: { in: tokIn, out: tokOut } });
            }
            messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(gated) });
            continue;
          }

          const handler = REGISTRY[name];
          let result: unknown;
          try {
            result = handler ? await handler(sb, userId, args) : { error: `unknown tool ${name}` };
          } catch (e) {
            result = { error: e instanceof Error ? e.message : String(e) };
          }
          messages.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(result) });
        }
        continue;
      }

      const text = (msg?.content ?? "").trim();
      await logTokens(sb, userId, tokIn, tokOut);
      return reply({ reply: text, tokens: { in: tokIn, out: tokOut } });
    }

    // Ran out of tool-loop steps. Instead of a canned failure, force one final
    // TOOL-FREE call so the model must explain in plain text what it found or
    // what's blocking it (e.g. "no track called 'gats' in Anime Music").
    console.log(`loop hit MAX_STEPS (${MAX_STEPS}) without a final answer — wrapping up`);
    let wrapUp = "I couldn't finish that — try rephrasing (e.g. give the exact track name).";
    try {
      messages.push({
        role: "user",
        content:
          "(You've used all your tool calls. Answer now in plain text using only what the tools already returned. If you couldn't find the playlist or track, say so plainly and suggest the exact name to try.)",
      });
      const finalJson = await callGroq(groqKey, messages, false);
      const fu = finalJson.usage ?? {};
      tokIn += fu.prompt_tokens ?? 0;
      tokOut += fu.completion_tokens ?? 0;
      const finalText = (finalJson.choices?.[0]?.message?.content ?? "").trim();
      if (finalText) wrapUp = finalText;
    } catch (e) {
      console.error("wrap-up call failed:", e);
    }
    await logTokens(sb, userId, tokIn, tokOut);
    return reply({ reply: wrapUp, tokens: { in: tokIn, out: tokOut } });
  } catch (err) {
    console.error("ai-chat error:", err);
    // A rate-limit that survived retries is expected on the free tier — show it
    // as a normal, calm assistant message rather than a scary "Internal error".
    if (err instanceof RateLimitError) {
      return reply({ reply: err.message });
    }
    return reply({ error: "Internal error", details: err instanceof Error ? err.message : String(err) }, 500);
  }
});

async function logTokens(sb: SupabaseClient, userId: string, tin: number, tout: number) {
  try {
    await sb.from("token_usage").insert({
      user_id: userId, provider: "groq", model: MODEL,
      tokens_in: tin, tokens_out: tout, tokens_total: tin + tout,
    });
  } catch (_) { /* logging must never break the reply */ }
}
