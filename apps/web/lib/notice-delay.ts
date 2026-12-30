export const delayChoices = [[15, '15 minutos'], [60, '1 hora'], [240, '4 horas']] as const;

// Persist only a deadline and an opaque change marker, never names, amounts or task details.
export function noticeMarker(parts: string[]) {
  let hash = 2166136261;
  for (const char of JSON.stringify([...parts].sort())) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function readDelay(raw: string | null, marker: string, now: number) {
  if (!raw) return 0;
  try {
    const entry = JSON.parse(raw);
    if (entry.marker === marker && Number.isSafeInteger(entry.until) &&
        entry.until > now && entry.until <= now + 240 * 60000) return entry.until as number;
  } catch { /* Invalid settings must never suppress a notice. */ }
  return 0;
}
