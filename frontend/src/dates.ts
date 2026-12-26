// Plan dates are plain local days ("2027-01-02"): always built from the parts, because
// new Date("2027-01-02") is midnight UTC and can land on the day before.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function parseDay(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "2 Jan" */
export function shortDate(iso: string): string {
  const d = parseDay(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "Sat" */
export function weekday(iso: string): string {
  return DAYS[parseDay(iso).getDay()];
}

/** "Sat 2 Jan" */
export function dayDate(iso: string): string {
  return `${weekday(iso)} ${shortDate(iso)}`;
}

/** Monday of the week the day falls in. */
export function weekStart(iso: string): string {
  const d = parseDay(iso);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return isoDay(d);
}

/** 150 → "2h30", 45 → "45 min" */
export function duration(min: number): string {
  const m = Math.round(min);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

export function num(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
