/**
 * Toast — brief messages in the bottom-LEFT corner, with an optional action.
 *
 * Left, not right: dialogs put their buttons bottom-right, and a toast can
 * outlive the dialog that raised it (the 30-second Undo). On the right it would
 * sit on top of the next dialog's Schedule and Cancel buttons.
 *
 *   const { toast } = useToast();
 *   toast({
 *     title: "Scheduled for 3 playlists",
 *     tone: "success",
 *     action: { label: "Undo", onClick: undo },
 *     duration: 30_000,
 *     pauseOnInteraction: false, // the undo window is fixed on the server
 *   });
 *
 * Toasts never take focus. A separate polite live region announces them.
 */

"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";

export type ToastTone = "info" | "success" | "warning" | "danger";

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  /** One button. Clicking it runs `onClick` and dismisses the toast. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds before auto-dismiss. Default 5000. */
  duration?: number;
  /**
   * Hold the timer while the pointer or focus is on the toast. Default true.
   * Set false when the action stops working at a fixed time.
   */
  pauseOnInteraction?: boolean;
}

interface ToastItem extends ToastOptions {
  id: number;
}

interface ToastApi {
  /** Shows a toast and returns its id. */
  toast: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const DEFAULT_DURATION = 5000;
const MAX_VISIBLE = 3;

const TONES: Record<ToastTone, { className: string; icon: LucideIcon }> = {
  info: { className: "text-info", icon: Info },
  success: { className: "text-success", icon: CheckCircle2 },
  warning: { className: "text-warning", icon: AlertTriangle },
  danger: { className: "text-danger", icon: XCircle },
};

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback((options: ToastOptions) => {
    const id = ++nextId.current;
    setToasts((prev) => {
      const next = [...prev, { ...options, id }];
      if (next.length <= MAX_VISIBLE) return next;
      // Over the limit: drop the oldest one that has no action to lose.
      const drop = Math.max(0, next.findIndex((t) => !t.action));
      return next.filter((_, i) => i !== drop);
    });
    return id;
  }, []);

  const api = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);
  const latest = toasts.at(-1);

  return (
    <ToastContext.Provider value={api}>
      {children}

      <section
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-4 left-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
      >
        {/* Always mounted, so screen readers are watching before the first toast.
            The key re-announces a message that repeats word for word. */}
        <div role="status" className="sr-only">
          {latest && (
            <span key={latest.id}>
              {[
                latest.title,
                latest.description,
                latest.action && `${latest.action.label} available`,
              ]
                .filter(Boolean)
                .join(". ")}
            </span>
          )}
        </div>

        {toasts.map((t) => (
          <ToastCard key={t.id} item={t} onDismiss={dismiss} />
        ))}
      </section>
    </ToastContext.Provider>
  );
}

function ToastCard({
  item,
  onDismiss,
}: {
  item: ToastItem;
  onDismiss: (id: number) => void;
}) {
  const {
    id,
    title,
    description,
    tone = "info",
    action,
    duration = DEFAULT_DURATION,
    pauseOnInteraction = true,
  } = item;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = pauseOnInteraction && (hovered || focused);
  const remaining = useRef(duration);

  useEffect(() => {
    if (paused) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => onDismiss(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - startedAt;
    };
  }, [paused, id, onDismiss]);

  const { className, icon: Icon } = TONES[tone];

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-border bg-surface p-3 text-foreground shadow-xl animate-pop-in"
    >
      <Icon className={`mt-0.5 w-4 h-4 flex-shrink-0 ${className}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      {action && (
        <button
          type="button"
          onClick={() => {
            onDismiss(id);
            action.onClick();
          }}
          className="-my-0.5 flex-shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-accent transition-colors hover:bg-accent/10 cursor-pointer"
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label="Dismiss notification"
        className="-my-0.5 flex-shrink-0 rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer"
      >
        <X className="w-3.5 h-3.5" aria-hidden />
      </button>
    </div>
  );
}
