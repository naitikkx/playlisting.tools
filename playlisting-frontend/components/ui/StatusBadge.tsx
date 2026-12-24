/**
 * StatusBadge — a status as icon + word, so it never relies on color alone.
 */

import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  Info,
  XCircle,
  type LucideIcon,
} from "lucide-react";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

const TONES: Record<StatusTone, { className: string; icon: LucideIcon }> = {
  neutral: { className: "bg-neutral/10 text-neutral", icon: Circle },
  info: { className: "bg-info/10 text-info", icon: Info },
  success: { className: "bg-success/10 text-success", icon: CheckCircle2 },
  warning: { className: "bg-warning/10 text-warning", icon: AlertTriangle },
  danger: { className: "bg-danger/10 text-danger", icon: XCircle },
};

interface StatusBadgeProps {
  label: string;
  tone?: StatusTone;
  /** Overrides the tone's default icon. */
  icon?: LucideIcon;
}

export default function StatusBadge({
  label,
  tone = "neutral",
  icon,
}: StatusBadgeProps) {
  const Icon = icon ?? TONES[tone].icon;
  return (
    <span
      className={`inline-flex flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-medium ${TONES[tone].className}`}
    >
      <Icon className="w-3 h-3" aria-hidden />
      {label}
    </span>
  );
}
