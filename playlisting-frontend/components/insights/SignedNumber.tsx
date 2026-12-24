/**
 * SignedNumber — a change shown as arrow + sign + number.
 *
 * Only the arrow is colored. The sign and the arrow's direction already say
 * which way it went, so nothing is lost without color.
 */

import { TrendingDown, TrendingUp } from "lucide-react";

interface SignedNumberProps {
  value: number;
  /** Decimals to show at most. */
  digits?: number;
  suffix?: string;
}

export function formatSigned(value: number, digits = 0): string {
  return value.toLocaleString(undefined, {
    maximumFractionDigits: digits,
    signDisplay: "exceptZero",
  });
}

export default function SignedNumber({
  value,
  digits = 0,
  suffix = "",
}: SignedNumberProps) {
  // Judge the rounded value, so 0.04 shown as "0" does not get an arrow.
  const rounded = Number(value.toFixed(digits));
  const Icon = rounded > 0 ? TrendingUp : TrendingDown;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {rounded !== 0 && (
        <Icon
          className={`w-3 h-3 flex-shrink-0 ${
            rounded > 0 ? "text-success" : "text-danger"
          }`}
          aria-hidden
        />
      )}
      {formatSigned(value, digits)}
      {suffix}
    </span>
  );
}
