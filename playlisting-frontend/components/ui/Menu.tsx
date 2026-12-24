/**
 * Menu — a button that opens a list of actions.
 *
 * Keyboard: Enter / Space / ArrowDown open on the first item, ArrowUp on the
 * last; arrows, Home and End move; a letter jumps to a match; Escape or Tab
 * closes. The list is portalled with fixed positioning, so it is never clipped
 * by a scrolling pane, and it flips above the button when space runs out.
 */

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { LucideIcon } from "lucide-react";

export interface MenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  tone?: "default" | "danger";
  disabled?: boolean;
  onSelect: () => void;
}

interface MenuProps {
  /** Accessible name of the button and the list. */
  label: string;
  /** What the button shows, e.g. an icon or avatar. */
  trigger: React.ReactNode;
  triggerClassName?: string;
  items: MenuItem[];
  /** Non-interactive content above the items, e.g. the account name. */
  header?: React.ReactNode;
  /** Which edge of the button the list lines up with. Default "end" (right). */
  align?: "start" | "end";
}

const GAP = 4;
const ITEM_HEIGHT = 36;
const HEADER_HEIGHT = 56;

export default function Menu({
  label,
  trigger,
  triggerClassName = "rounded-md p-1.5 text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer",
  items,
  header,
  align = "end",
}: MenuProps) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<(HTMLButtonElement | null)[]>([]);
  /** null = closed; otherwise where to draw the list. */
  const [position, setPosition] = useState<React.CSSProperties | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const open = position !== null;

  const enabled = items.flatMap((item, i) => (item.disabled ? [] : [i]));

  function openAt(edge: "first" | "last") {
    const button = triggerRef.current;
    if (!button) return;
    const rect = button.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const height =
      items.length * ITEM_HEIGHT + (header ? HEADER_HEIGHT : 0) + 10;
    const below = clientHeight - rect.bottom - GAP * 2;
    const above = rect.top - GAP * 2;
    const flip = height > below && above > below;
    setPosition({
      ...(flip
        ? { bottom: clientHeight - rect.top + GAP }
        : { top: rect.bottom + GAP }),
      ...(align === "end"
        ? { right: clientWidth - rect.right }
        : { left: rect.left }),
      maxHeight: flip ? above : below,
    });
    setActiveIndex((edge === "first" ? enabled[0] : enabled.at(-1)) ?? 0);
  }

  function close(returnFocus: boolean) {
    setPosition(null);
    if (returnFocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (open) itemsRef.current[activeIndex]?.focus({ preventScroll: true });
  }, [open, activeIndex]);

  // Close when the user clicks elsewhere, or when the button moves away.
  useEffect(() => {
    if (!open) return;
    function handleOutside(e: Event) {
      const target = e.target;
      if (
        target instanceof Node &&
        (menuRef.current?.contains(target) ||
          (e.type === "pointerdown" && triggerRef.current?.contains(target)))
      ) {
        return;
      }
      setPosition(null);
    }
    document.addEventListener("pointerdown", handleOutside);
    window.addEventListener("scroll", handleOutside, true);
    window.addEventListener("resize", handleOutside);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      window.removeEventListener("scroll", handleOutside, true);
      window.removeEventListener("resize", handleOutside);
    };
  }, [open]);

  function handleTriggerKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openAt(e.key === "ArrowDown" ? "first" : "last");
    }
  }

  function handleMenuKeyDown(e: React.KeyboardEvent) {
    const at = enabled.indexOf(activeIndex);
    switch (e.key) {
      case "Escape":
      case "Tab":
        e.preventDefault(); // also keeps a surrounding Dialog open
        close(true);
        return;
      case "ArrowDown":
        e.preventDefault();
        setActiveIndex(enabled[(at + 1) % enabled.length] ?? 0);
        return;
      case "ArrowUp":
        e.preventDefault();
        setActiveIndex(enabled[at <= 0 ? enabled.length - 1 : at - 1] ?? 0);
        return;
      case "Home":
        e.preventDefault();
        setActiveIndex(enabled[0] ?? 0);
        return;
      case "End":
        e.preventDefault();
        setActiveIndex(enabled.at(-1) ?? 0);
        return;
    }
    if (/^\S$/.test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const match = [...enabled.slice(at + 1), ...enabled.slice(0, at + 1)].find(
        (i) => items[i].label.toLowerCase().startsWith(e.key.toLowerCase())
      );
      if (match !== undefined) setActiveIndex(match);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close(true) : openAt("first"))}
        onKeyDown={handleTriggerKeyDown}
        className={triggerClassName}
      >
        {trigger}
      </button>

      {open &&
        createPortal(
          // Clicks bubble through portals in React; keep them off a parent row.
          <div
            ref={menuRef}
            style={position}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-[70] min-w-44 max-w-72 overflow-y-auto rounded-xl border border-border bg-surface p-1 text-foreground shadow-xl animate-pop-in"
          >
            {header && (
              <div className="mb-1 border-b border-border px-2.5 py-2">
                {header}
              </div>
            )}
            <div
              id={id}
              role="menu"
              aria-label={label}
              onKeyDown={handleMenuKeyDown}
            >
              {items.map((item, i) => (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemsRef.current[i] = el;
                  }}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={item.disabled}
                  onMouseEnter={() => !item.disabled && setActiveIndex(i)}
                  onClick={() => {
                    // Focus first: a dialog opened by onSelect returns here.
                    close(true);
                    item.onSelect();
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors -outline-offset-2 disabled:opacity-50 cursor-pointer disabled:cursor-default ${
                    item.tone === "danger"
                      ? "text-danger focus:bg-danger/10"
                      : "focus:bg-raised"
                  }`}
                >
                  {item.icon && (
                    <item.icon className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
                  )}
                  {item.label}
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
