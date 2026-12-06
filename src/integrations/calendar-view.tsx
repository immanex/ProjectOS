import { useState } from "react";
import { CalendarClock, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/card";
import { OpenLink } from "@/components/ui/open-link";
import { SkeletonList } from "@/components/ui/states";
import { count, eventTime, parseDate } from "@/lib/format";
import { AppTile, ItemRow } from "./app-view";

/* What the Google Calendar page shows of one calendar. The panel keeps the requests; this only lays out what came back. */

type AgendaEvent = { id: string; summary: string; description: string | null; location: string | null; start: string | null; end: string | null; url: string | null };
type BusyTime = { start: string; end: string };

const month = new Intl.DateTimeFormat(undefined, { month: "short" });

/** The day an event starts, on a tile where other rows have an app's logo. */
function DayTile({ value }: { value: string | null }) {
  const date = value ? parseDate(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return <AppTile icon={<CalendarDays />} size="sm" />;
  return (
    <span aria-hidden="true" className="flex size-9 shrink-0 flex-col items-center justify-center rounded-lg border bg-card leading-none shadow-xs">
      <span className="text-[0.625rem] font-semibold text-brand">{month.format(date)}</span>
      <span className="mt-0.5 text-sm font-semibold tabular-nums">{date.getDate()}</span>
    </span>
  );
}

type CalendarAgendaProps = {
  events: AgendaEvent[];
  busyTimes: BusyTime[] | null;
  /** What the panel is waiting for: "events" while events load, "freebusy" while busy times load. */
  busy: string;
  /** Whether the last request went wrong, so an empty list isn't taken for a free month. */
  failed: boolean;
  hasMore: boolean;
  onLoadEvents: () => void;
  onMoreEvents: () => void;
  onCheckBusy: () => void;
};

/** One calendar's next 30 days, and when it's busy, read from Google Calendar only when asked. Key it by calendar so it starts afresh for each one. */
export function CalendarAgenda({ events, busyTimes, busy, failed, hasMore, onLoadEvents, onMoreEvents, onCheckBusy }: CalendarAgendaProps) {
  // Which button asked for events last, so only that one shows it's waiting.
  const [asked, setAsked] = useState<"first" | "more" | null>(null);
  const loadingFirst = busy === "events" && asked === "first";
  const loadingMore = busy === "events" && asked === "more";
  const checkingBusy = busy === "freebusy";

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button disabled={Boolean(busy)} loading={loadingFirst} onClick={() => { setAsked("first"); onLoadEvents(); }} size="sm" variant="outline">
          {!loadingFirst && <CalendarDays aria-hidden="true" />}
          {asked ? "Check events again" : "Show upcoming events"}
        </Button>
        <Button disabled={Boolean(busy)} loading={checkingBusy} onClick={onCheckBusy} size="sm" variant="outline">
          {!checkingBusy && <CalendarClock aria-hidden="true" />}
          Check when it's busy
        </Button>
      </div>

      {busyTimes && (
        <div className="mt-4 rounded-xl border bg-card px-4 py-3.5 shadow-xs sm:px-5" role="status">
          <p className="text-sm font-medium">
            {busyTimes.length === 0 ? "Free for all of the next 7 days" : `Busy ${count(busyTimes.length, "time")} in the next 7 days`}
          </p>
          {busyTimes.length > 0 && (
            <ul className="mt-1.5 space-y-1 text-13 text-muted-foreground">
              {busyTimes.map((time) => <li key={`${time.start}-${time.end}`}>{eventTime(time.start, time.end)}</li>)}
            </ul>
          )}
        </div>
      )}

      {loadingFirst && events.length === 0 ? (
        <SkeletonList className="mt-4" label="Loading events" rows={3} />
      ) : events.length > 0 ? (
        <List className="mt-4">
          {events.map((event) => (
            <ItemRow
              actions={event.url ? <OpenLink app="Google Calendar" title={event.summary || "the event"} url={event.url} /> : undefined}
              key={event.id}
              meta={(
                <>
                  <span>{event.start ? eventTime(event.start, event.end) : "No time given"}</span>
                  {event.location && <span>{event.location}</span>}
                </>
              )}
              note={event.description ? <span className="line-clamp-3 whitespace-pre-line">{event.description}</span> : undefined}
              tile={<DayTile value={event.start} />}
              title={event.summary || "Untitled event"}
            />
          ))}
        </List>
      ) : asked && !failed ? (
        <p className="mt-4 rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground sm:px-5">Nothing in the next 30 days.</p>
      ) : null}

      {hasMore && (
        <Button className="mt-3" disabled={Boolean(busy)} loading={loadingMore} onClick={() => { setAsked("more"); onMoreEvents(); }} size="sm" variant="outline">Show more</Button>
      )}
    </>
  );
}
