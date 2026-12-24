/**
 * Brand — the Daily Dosa Music logo, in the two shapes the app uses.
 *
 *   <BrandMark size={28} />   the vinyl disc on its own (header, login card)
 *   <PoweredBy />             the "Powered by Daily Dosa Music" line
 *
 * Both pictures are cut from the one logo file (docs/raw/dailydosaicon.jpeg):
 *   /brand/daily-dosa-mark.png      the disc, round, transparent around it, so
 *                                   it sits on a dark or a light background
 *   /brand/daily-dosa-wordmark.png  the full logo on its own black background,
 *                                   so it is always shown inside a black tile
 * The browser-tab icons (app/favicon.ico, app/icon.png, app/apple-icon.png) are
 * the same disc; Next.js picks those three up by file name.
 */

import Image from "next/image";

/** The disc. Decorative by default: the app name is written next to it. */
export function BrandMark({
  size,
  className = "",
}: {
  size: number;
  className?: string;
}) {
  return (
    <Image
      src="/brand/daily-dosa-mark.png"
      alt=""
      width={size}
      height={size}
      priority
      className={`flex-shrink-0 select-none ${className}`}
    />
  );
}

/**
 * "Powered by Daily Dosa Music".
 *   compact  one line of text with the small disc (bottom of the sidebar)
 *   full     the words "Powered by" above the full logo (login page)
 */
export function PoweredBy({
  variant = "compact",
  className = "",
}: {
  variant?: "compact" | "full";
  className?: string;
}) {
  if (variant === "full") {
    return (
      <div className={`flex flex-col items-center gap-2 ${className}`}>
        <span className="text-xs text-muted">Powered by</span>
        {/* The logo carries its own black background, hence the black tile. */}
        <span className="inline-flex rounded-lg bg-black px-2 py-1">
          <Image
            src="/brand/daily-dosa-wordmark.png"
            alt="Daily Dosa Music"
            width={114}
            height={48}
            className="select-none"
          />
        </span>
      </div>
    );
  }

  return (
    <p className={`flex items-center gap-1.5 text-[11px] text-muted ${className}`}>
      <BrandMark size={14} />
      <span className="truncate">
        Powered by <span className="font-medium text-foreground">Daily Dosa Music</span>
      </span>
    </p>
  );
}
