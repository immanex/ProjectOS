import { fullDateTime, timeAgo } from "@/lib/format";

/** A moment in plain words, with the exact time on hover. */
export function TimeAgo({ value, className }: { value: string; className?: string }) {
  return <time className={className} dateTime={value} title={fullDateTime(value)}>{timeAgo(value)}</time>;
}
