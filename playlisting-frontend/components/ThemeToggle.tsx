/**
 * ThemeToggle — switches between the dark and light theme.
 */

"use client";

import { Moon, Sun } from "lucide-react";
import { useUIStore } from "@/stores/uiStore";

export default function ThemeToggle() {
  const theme = useUIStore((s) => s.theme);
  const setTheme = useUIStore((s) => s.setTheme);
  const next = theme === "dark" ? "light" : "dark";

  return (
    <button
      onClick={() => setTheme(next)}
      title={`Switch to ${next} theme`}
      aria-label={`Switch to ${next} theme`}
      className="rounded-lg p-2 text-muted transition-colors hover:bg-raised hover:text-foreground cursor-pointer"
    >
      {/* CSS picks the icon, so it is right before React hydrates. */}
      <Sun className="hidden w-3.5 h-3.5 dark:block" />
      <Moon className="w-3.5 h-3.5 dark:hidden" />
    </button>
  );
}
