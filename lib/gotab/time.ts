/** GoTab timestamps are UTC but often omit the `Z` / offset suffix. */
export function parseGoTabTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (/[zZ]$/.test(trimmed) || /[+-]\d{2}:\d{2}$/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : ms;
  }

  const ms = Date.parse(`${trimmed}Z`);
  return Number.isNaN(ms) ? null : ms;
}

export function elapsedSecondsBetween(
  start: string | null | undefined,
  end: string | null | undefined,
): number | null {
  const startMs = parseGoTabTimestamp(start);
  const endMs = parseGoTabTimestamp(end);
  if (startMs == null || endMs == null) return null;
  return Math.max(0, Math.floor((endMs - startMs) / 1000));
}

export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}

export function formatLocalTime(iso: string | null | undefined): string | null {
  const ms = parseGoTabTimestamp(iso);
  if (ms == null) return null;
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(ms);
}
