export const reminderMs = 24 * 60 * 60 * 1000;

// O cancelamento vale apenas para a sessão. Adiar vale entre sessões até o prazo.
export function updateDelay(cancelled: boolean, until: number, now: number) {
  if (cancelled) return null;
  if (!Number.isFinite(until) || until <= now || until - now > reminderMs) return 0;
  return until - now;
}
