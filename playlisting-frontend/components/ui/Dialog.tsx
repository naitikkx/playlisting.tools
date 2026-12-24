/**
 * Dialog — modal window primitive.
 *
 * Keeps Tab inside, closes on Escape or a backdrop click, and gives focus back
 * to whatever had it when the dialog opened. The body scrolls; header and
 * footer stay put. Rendered in a portal, and safe to stack.
 */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const SIZES = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-5xl" };

interface DialogProps {
  open: boolean;
  /** Called on Escape, backdrop click and the close button. */
  onClose: () => void;
  /** Names the dialog for screen readers and shows as its heading. */
  title: string;
  description?: string;
  /** Decorative icon before the title. */
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** Sticky action row. Omit for no footer. */
  footer?: React.ReactNode;
  size?: keyof typeof SIZES;
  /** Element to focus on open. Defaults to the first control in the body. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /** Set false when a stray click would lose typed input. */
  closeOnBackdrop?: boolean;
}

export default function Dialog({ open, ...props }: DialogProps) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(<DialogWindow {...props} />, document.body);
}

// Open dialogs, topmost last. Only the topmost one reacts to the keyboard.
const stack: string[] = [];

function visibleFocusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && el.getClientRects().length > 0
  );
}

function DialogWindow({
  onClose,
  title,
  description,
  icon,
  children,
  footer,
  size = "sm",
  initialFocusRef,
  closeOnBackdrop = true,
}: Omit<DialogProps, "open">) {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  // Read during the first render: an autoFocus child moves focus before effects.
  const [trigger] = useState(() => document.activeElement);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    stack.push(id);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    if (!panel.contains(document.activeElement)) {
      const target =
        initialFocusRef?.current ??
        visibleFocusables(bodyRef.current)[0] ??
        visibleFocusables(footerRef.current)[0] ??
        panel;
      target.focus();
    }

    // On window rather than the panel: focus falls back to <body> when the
    // focused control is disabled or removed, and both keys must still work.
    function handleKeyDown(e: KeyboardEvent) {
      if (stack.at(-1) !== id || e.defaultPrevented || e.isComposing) return;

      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== "Tab" || !panel) return;

      const items = visibleFocusables(panel);
      const active = document.activeElement;
      const first = items[0] ?? panel;
      const last = items.at(-1) ?? panel;
      const outside = !panel.contains(active) || active === panel;
      if (e.shiftKey && (outside || active === first)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (outside || active === last)) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      stack.splice(stack.indexOf(id), 1);
      document.body.style.overflow = previousOverflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [id, initialFocusRef, trigger]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-overlay animate-overlay-in"
        onMouseDown={(e) => {
          // Keep focus where it is, so closing can hand it back cleanly.
          e.preventDefault();
          if (closeOnBackdrop) onClose();
        }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        className={`relative flex max-h-full w-full ${SIZES[size]} flex-col overflow-hidden rounded-2xl border border-border bg-surface text-foreground shadow-2xl outline-none animate-pop-in`}
      >
        <div className="flex flex-shrink-0 items-start justify-between gap-4 px-6 pt-5 pb-4">
          <div className="min-w-0">
            <h2
              id={`${id}-title`}
              className="flex items-center gap-2 text-sm font-semibold"
            >
              {icon}
              {title}
            </h2>
            {description && (
              <p id={`${id}-description`} className="mt-1 text-xs text-muted">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-m-1.5 flex-shrink-0 rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer [@media(pointer:coarse)]:-m-3.5 [@media(pointer:coarse)]:p-3.5"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>

        {/* pt-1 leaves room for a focus ring on the first control. */}
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-6 pt-1 pb-5">
          {children}
        </div>

        {footer && (
          <div
            ref={footerRef}
            className="flex-shrink-0 border-t border-border px-6 py-4"
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
