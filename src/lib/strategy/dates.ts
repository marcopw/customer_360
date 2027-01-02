/** Calendar dates as YYYY-MM-DD strings. */

/** The same calendar date one year earlier; 29 February becomes 28 February. */
export function yearBefore(d: string): string {
  const y = Number(d.slice(0, 4)) - 1;
  return d.slice(5) === "02-29" ? `${y}-02-28` : `${y}${d.slice(4)}`;
}

/** n months later. The last day of a month stays the last day of a month, and a day that month lacks becomes its last day. */
export function addMonths(d: string, n: number): string {
  const [y, m, day] = d.split("-").map(Number);
  const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const at = new Date(Date.UTC(y, m - 1 + n, 1));
  const end = last(at.getUTCFullYear(), at.getUTCMonth() + 1);
  return `${at.toISOString().slice(0, 8)}${String(day === last(y, m) ? end : Math.min(day, end)).padStart(2, "0")}`;
}
