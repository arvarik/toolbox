/**
 * Pure FSRS-6 core math and UTC/FIRe timestamp helpers shared safely
 * between server schedulers and browser review telemetry.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

/** FSRS-6 trainable decay exponent w[20] (default). */
export const FSRS6_W20 = 0.1542;

/** Computes the FSRS-6 flat power-law scaling factor: 0.9^(-1/w20) - 1. */
export function fsrs6Factor(w20: number = FSRS6_W20): number {
  return Math.pow(0.9, -1 / w20) - 1;
}

/**
 * Parses both SQLite UTC timestamps (`YYYY-MM-DD HH:MM:SS`) and ISO-8601
 * strings (`...Z` or explicit offset) consistently as UTC epoch milliseconds.
 */
export function parseUtcTimestampMs(raw: string | null | undefined): number {
  if (!raw || typeof raw !== "string") return Number.NaN;
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed)) {
    return Date.parse(`${trimmed.replace(" ", "T")}Z`);
  }
  if (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(trimmed) &&
    !/[Zz]|[+-]\d{2}:?\d{2}$/.test(trimmed)
  ) {
    return Date.parse(`${trimmed}Z`);
  }
  return Date.parse(trimmed);
}

/**
 * Computes FSRS-6 retrievability R(t, S) in [0, 1].
 * R(0, S) = 1, R(S, S) = 0.9.
 */
export function retrievability(
  elapsedDays: number,
  stability: number,
  w20: number = FSRS6_W20,
): number {
  if (!(stability > 0)) return 0;
  const t = Math.max(0, elapsedDays);
  if (t === 0) return 1;
  const factor = fsrs6Factor(w20);
  return Math.pow(1 + (factor * t) / stability, -w20);
}

export interface ElapsedDaysCardInput {
  last_reviewed?: string | null;
  next_review?: string | null;
  interval?: number | null;
}

/**
 * Derives elapsed days since last review (or FIRe implicit-credit anchor).
 * Uses `next_review - scheduledInterval` whenever that implied anchor is newer
 * than `last_reviewed` — continuously across both future and overdue dates so
 * R% never snaps discontinuously when a FIRe-extended due timestamp arrives.
 */
export function deriveReviewElapsedDays(
  card: ElapsedDaysCardInput,
  fallbackStability: number,
  nowMs: number,
  opts: { minDays?: number } = {},
): number {
  const minDays = opts.minDays ?? 0.5;
  const scheduledInterval = card.interval || fallbackStability;
  const lastMs = card.last_reviewed
    ? parseUtcTimestampMs(card.last_reviewed)
    : Number.NaN;
  const nextMs = card.next_review
    ? parseUtcTimestampMs(card.next_review)
    : Number.NaN;

  if (Number.isFinite(lastMs)) {
    if (Number.isFinite(nextMs) && scheduledInterval > 0) {
      const anchorMs = nextMs - scheduledInterval * DAY_MS;
      if (anchorMs > lastMs) {
        return Math.max(0, (nowMs - anchorMs) / DAY_MS);
      }
    }
    return Math.max(0, (nowMs - lastMs) / DAY_MS);
  }
  if (Number.isFinite(nextMs)) {
    const daysUntilDue = (nextMs - nowMs) / DAY_MS;
    return Math.max(minDays, scheduledInterval - daysUntilDue);
  }
  return Math.max(minDays, scheduledInterval);
}

export interface RetrievabilityTelemetryInput extends ElapsedDaysCardInput {
  state?: number | null;
  stability?: number | null;
}

/**
 * Computes current live FSRS-6 retrievability percentage (0..100) for card telemetry.
 * Returns null for New cards or cards without finite stability.
 */
export function computeFsrsRetrievabilityPct(
  card: RetrievabilityTelemetryInput,
  nowMs: number = Date.now(),
): number | null {
  if (!card.state || card.state === 0) return null;
  const s =
    typeof card.stability === "number" && card.stability > 0
      ? card.stability
      : null;
  if (!s) return null;
  if (!card.last_reviewed && !card.next_review) return 100;
  const elapsedDays = deriveReviewElapsedDays(card, s, nowMs, { minDays: 0 });
  return Math.round(retrievability(elapsedDays, s) * 100);
}
