const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * A duration in seconds as its two largest units, rounded to whole minutes:
 * "< 1 min", "45 min", "3 h 20 min", "2 d 4 h".
 */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.round(seconds / MINUTE);
  if (totalMinutes < 1) return '< 1 min';
  const days = Math.floor((totalMinutes * MINUTE) / DAY);
  const hours = Math.floor(((totalMinutes * MINUTE) % DAY) / HOUR);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
  return `${minutes} min`;
}
