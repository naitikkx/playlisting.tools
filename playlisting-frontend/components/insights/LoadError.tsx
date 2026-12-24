/**
 * LoadError — says what failed to load and offers to try again.
 */

import { AlertCircle, RotateCw } from "lucide-react";

interface LoadErrorProps {
  title: string;
  /** The technical reason, e.g. the database's message. */
  detail: string;
  onRetry: () => void;
  /** One slim row, for when older data is still on screen below it. */
  compact?: boolean;
}

export default function LoadError({
  title,
  detail,
  onRetry,
  compact = false,
}: LoadErrorProps) {
  return (
    <div
      role="alert"
      className={
        compact
          ? "flex items-center gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-2.5"
          : "flex flex-col items-center gap-3 px-6 py-16 text-center"
      }
    >
      <AlertCircle
        className={`flex-shrink-0 text-danger ${compact ? "w-4 h-4" : "w-6 h-6"}`}
        aria-hidden
      />
      <div className={compact ? "min-w-0 flex-1" : ""}>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-0.5 break-words text-xs text-muted">{detail}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-raised px-3 py-1.5 text-xs font-medium transition-colors hover:bg-raised-hover cursor-pointer"
      >
        <RotateCw className="w-3.5 h-3.5" aria-hidden />
        Try again
      </button>
    </div>
  );
}
