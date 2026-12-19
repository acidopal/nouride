/** `"15m"` → 900000. A bare number passes through, so a caller with a computed value needs no unit. */
export function parseWindow(window: string | number): number {
  if (typeof window === "number") {
    if (!Number.isFinite(window) || window <= 0) throw new Error(`window must be positive, got ${window}`);
    return window;
  }
  const match = /^(\d+)(ms|s|m|h)$/.exec(window.trim());
  if (!match) throw new Error(`window must look like "500ms", "30s", "15m" or "1h", got "${window}"`);
  const n = Number(match[1]);
  const unit = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000 }[match[2] as "ms" | "s" | "m" | "h"];
  if (n <= 0) throw new Error(`window must be positive, got "${window}"`);
  return n * unit;
}
