const DAY = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/u;

/** Deadlines are plain dates. `new Date("2026-03-12")` would read them as UTC and show the day before in the Americas. */
export function parseDate(value: string) {
  if (!DATE_ONLY.test(value)) return new Date(value);
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Whole calendar days from now: 0 is today, 1 tomorrow, -1 yesterday. */
export function daysFromNow(value: string, now = new Date()) {
  return Math.round((midnight(parseDate(value)) - midnight(now)) / DAY);
}

function plainDate(date: Date, now: Date, locale?: string) {
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year }).format(date);
}

/** "just now", "5 minutes ago", "yesterday", "3 days ago", then the date. */
export function timeAgo(value: string, now = new Date(), locale?: string) {
  const date = new Date(value);
  const elapsed = now.getTime() - date.getTime();
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const days = daysFromNow(value, now);
  if (elapsed < 45_000 && days === 0) return "just now";
  if (elapsed < 3_600_000) return relative.format(-Math.max(1, Math.round(elapsed / 60_000)), "minute");
  if (days === 0) return relative.format(-Math.round(elapsed / 3_600_000), "hour");
  if (days > -7) return relative.format(days, "day");
  return plainDate(date, now, locale);
}

/** For deadlines: "today", "tomorrow", "Friday", then the date. Reads naturally after "Due". */
export function nearbyDate(value: string, now = new Date(), locale?: string) {
  const date = parseDate(value);
  const days = daysFromNow(value, now);
  if (Math.abs(days) <= 1) return new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day");
  if (days > 1 && days < 7) return new Intl.DateTimeFormat(locale, { weekday: "long" }).format(date);
  return plainDate(date, now, locale);
}

/** "12 March 2026", for places that need the exact day. */
export function fullDate(value: string, locale?: string) {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" }).format(parseDate(value));
}

export function fullDateTime(value: string, locale?: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(new Date(value));
}

/** For dividing a conversation by day: "Today", "Yesterday", then "Monday 30 November". */
export function dayHeading(value: string, now = new Date(), locale?: string) {
  const days = daysFromNow(value, now);
  if (days === 0) return "Today";
  if (days === -1) return "Yesterday";
  const date = new Date(value);
  const year = date.getFullYear() === now.getFullYear() ? undefined : "numeric";
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year }).format(date);
}

export function clockTime(value: string, locale?: string) {
  return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

/** "Friday 12 March, 15:00 to 15:30". All-day events arrive as plain dates and end the day after their last one. */
export function eventTime(start: string, end: string | null, locale?: string) {
  const longDay = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" });
  const first = parseDate(start);
  if (DATE_ONLY.test(start)) {
    const last = end ? new Date(parseDate(end).getTime() - DAY / 2) : first;
    return midnight(last) > midnight(first) ? `${longDay.format(first)} to ${longDay.format(last)}` : `${longDay.format(first)}, all day`;
  }
  const opening = `${longDay.format(first)}, ${clockTime(start, locale)}`;
  if (!end) return opening;
  const sameDay = midnight(first) === midnight(new Date(end));
  return `${opening} to ${sameDay ? "" : `${longDay.format(new Date(end))}, `}${clockTime(end, locale)}`;
}

export function fileSize(bytes: number, locale?: string) {
  const [unit, value] = bytes < 1_000_000 ? ["kilobyte", Math.max(1, bytes / 1_000)] : ["megabyte", bytes / 1_000_000];
  return new Intl.NumberFormat(locale, { style: "unit", unit: unit as string, maximumFractionDigits: (value as number) < 10 && unit === "megabyte" ? 1 : 0 }).format(value as number);
}

/** "Notion, Gmail, and WhatsApp". */
export function listOf(items: string[], locale?: string) {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(items);
}

/** "1 message", "12 messages". Pass the plural when adding an s isn't enough. */
export function count(value: number, singular: string, plural = `${singular}s`) {
  return `${new Intl.NumberFormat().format(value)} ${value === 1 ? singular : plural}`;
}
