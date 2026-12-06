# The brand redesign merge

`ui/brand-redesign` was merged into `main` on 6 December 2026. The branch changes presentation only: no migrations, edge functions, authorization, AI configuration or API contracts.

This file records how the one conflict was resolved, what changed behavior on purpose, and problems found along the way that are still open. Delete it once those are dealt with.

## How it was merged

1. The calendar event-update work, left uncommitted on `main` when the previous agent's session ended, was committed to `main` as `4a2dd7c`, with its encoding repaired.
2. `main` was merged into this branch. The one conflict, in `src/pages/google-calendar-panel.tsx`, was resolved as described below, and everything was checked again.
3. A follow-up commit changed how the panel's update flow shows its messages, as described in [After the merge](#after-the-merge).
4. `main` was fast-forwarded to the result.

```sh
git switch ui/brand-redesign
git merge main          # one conflict, in google-calendar-panel.tsx
```

## Resolving `src/pages/google-calendar-panel.tsx`

This branch changed only the panel's imports, its props, and its JSX. Every handler, query and message is as it was. Here's what each side changed:

| Part of the file | This branch | `main` (calendar event updates) | Result |
| --- | --- | --- | --- |
| Line 1 | unchanged | adds a byte order mark | Remove the byte order mark |
| Imports | new component imports; removes unused icons | unchanged | Take this branch |
| Types, `localDateTime` | unchanged | added | Take `main` |
| `buttonClass`, `selectClass` | removed | still used by the new block | Leave them removed. The block below replaces them. |
| Props | adds `accountControls` | unchanged | Take this branch |
| State, `prepareUpdate`, `refreshUpdateResult`, `confirmUpdate` | unchanged | added | Take `main` |
| The returned JSX | rewritten | adds resets, an update block, and mis-encoded characters | Take this branch, then apply the three steps below |

Git should merge everything except the JSX on its own.

### 1. Keep the resets

`main` clears the update draft whenever the account or calendar changes. Add the same resets to this branch's JSX in two places:

- The account `Select`'s `onChange` (only shown when there's more than one account):

  ```tsx
  onChange={(event) => { setConnectionId(event.target.value); setSelectedCalendarId(""); setEvents([]); setBusyTimes(null); setUpdateDraft(null); setUpdatePlan(null); }}
  ```

- The "View events" button on each calendar row:

  ```tsx
  onClick={() => { setSelectedCalendarId(calendar.id); setEvents([]); setBusyTimes(null); setUpdateDraft(null); setUpdatePlan(null); }}
  ```

### 2. Paste the restyled update block

Put this after the selected calendar's `Section`, the one that renders `CalendarAgenda`. It is `main`'s "Update a calendar event" block with the same conditions, state and handlers, built from the design system's components.

```tsx
{selectedCalendar && canDiscover && ["owner", "writer"].includes(selectedCalendar.schema_snapshot.access_role ?? "") && (
  <Section
    description="Choose an upcoming event, make your changes, then check them before Google Calendar is updated."
    title="Change an event"
  >
    <Field className="max-w-md" hint={events.length === 0 ? "Choose Show upcoming events first." : undefined} label="Event">
      {(control) => (
        <Select
          {...control}
          onChange={(event) => {
            const chosen = events.find((item) => item.id === event.target.value);
            setUpdateDraft(chosen ? { eventId: chosen.id, summary: chosen.summary,
              description: chosen.description ?? "", location: chosen.location ?? "",
              startLocal: localDateTime(chosen.start), endLocal: localDateTime(chosen.end),
              reminder: "keep" } : null);
            setUpdatePlan(null);
          }}
          value={updateDraft?.eventId ?? ""}
        >
          <option value="">Choose an event</option>
          {events.filter((event) => localDateTime(event.start) && localDateTime(event.end))
            .map((event) => <option key={event.id} value={event.id}>{event.summary}, {eventTime(event.start!, event.end)}</option>)}
        </Select>
      )}
    </Field>

    {updateDraft && (
      <Card className="mt-4 p-5 sm:p-6">
        <form className="grid gap-5 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void prepareUpdate(); }}>
          <Field className="sm:col-span-2" label="Title">
            {(control) => <Input {...control} maxLength={200} onChange={(event) => setUpdateDraft((current) => current ? { ...current, summary: event.target.value } : current)} required value={updateDraft.summary} />}
          </Field>
          <Field className="sm:col-span-2" label="Description" optional>
            {(control) => <Textarea {...control} maxLength={5000} onChange={(event) => setUpdateDraft((current) => current ? { ...current, description: event.target.value } : current)} value={updateDraft.description} />}
          </Field>
          <Field className="sm:col-span-2" label="Location" optional>
            {(control) => <Input {...control} maxLength={500} onChange={(event) => setUpdateDraft((current) => current ? { ...current, location: event.target.value } : current)} value={updateDraft.location} />}
          </Field>
          <Field label="Starts">
            {(control) => <Input {...control} onChange={(event) => setUpdateDraft((current) => current ? { ...current, startLocal: event.target.value } : current)} required type="datetime-local" value={updateDraft.startLocal} />}
          </Field>
          <Field label="Ends">
            {(control) => <Input {...control} onChange={(event) => setUpdateDraft((current) => current ? { ...current, endLocal: event.target.value } : current)} required type="datetime-local" value={updateDraft.endLocal} />}
          </Field>
          <Field label="Reminder">
            {(control) => (
              <Select {...control} onChange={(event) => setUpdateDraft((current) => current ? { ...current, reminder: event.target.value } : current)} value={updateDraft.reminder}>
                <option value="keep">Keep the event's reminders</option>
                <option value="default">Use the calendar's usual reminders</option>
                <option value="10">10 minutes before</option>
                <option value="30">30 minutes before</option>
                <option value="60">1 hour before</option>
                <option value="1440">1 day before</option>
              </Select>
            )}
          </Field>
          <div className="sm:col-span-2">
            <Button disabled={Boolean(busy) || !updateDraft.summary.trim()} loading={busy === "update-plan"} type="submit">Review the change</Button>
          </div>
        </form>
      </Card>
    )}

    {updatePlan && (
      <Card className="mt-4 p-5 sm:p-6">
        <h3 className="text-sm font-semibold">{updatePlan.status === "succeeded" ? "Google Calendar has the change" : "Check the change before it's made"}</h3>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-13 sm:grid-cols-[7rem_1fr]">
          <dt className="text-muted-foreground">Title</dt>
          <dd className="font-medium wrap-anywhere">{updatePlan.input.summary}</dd>
          <dt className="text-muted-foreground">When</dt>
          <dd>{eventTime(updatePlan.input.start_iso, updatePlan.input.end_iso)}</dd>
          <dt className="text-muted-foreground">Where</dt>
          <dd>{updatePlan.input.location ?? "No location"}</dd>
          <dt className="text-muted-foreground">Reminders</dt>
          <dd>{updatePlan.input.reminders_minutes === null ? "The event's own" : updatePlan.input.reminders_minutes.length ? listOf(updatePlan.input.reminders_minutes.map(reminderText)) : "The calendar's usual"}</dd>
          {updatePlan.input.description && (
            <>
              <dt className="text-muted-foreground">Description</dt>
              <dd className="whitespace-pre-line">{updatePlan.input.description}</dd>
            </>
          )}
        </dl>
        {updatePlan.status === "pending_confirmation" && (
          <div className="mt-5 flex flex-wrap gap-2">
            <Button disabled={Boolean(busy)} loading={busy === "update-execute"} onClick={() => void confirmUpdate()}>Change it in Google Calendar</Button>
            <Button onClick={() => setUpdatePlan(null)} variant="ghost">Cancel</Button>
          </div>
        )}
        {["executing", "reconciliation_required"].includes(updatePlan.status) && (
          <Notice
            action={<Button disabled={Boolean(busy)} loading={busy === "update-execute"} onClick={() => void confirmUpdate(true)} size="sm" variant="outline">Check again</Button>}
            className="mt-4"
            tone="warning"
          >
            Google Calendar hasn't confirmed the change yet. Check again before changing this event.
          </Notice>
        )}
        {updatePlan.status === "succeeded" && updatePlan.eventUrl && (
          <OpenLink app="Google Calendar" className="mt-4" title={updatePlan.input.summary} url={updatePlan.eventUrl} />
        )}
      </Card>
    )}
  </Section>
)}
```

Then add the imports and the small helper it uses:

```tsx
import { Card, List, Section } from "@/components/ui/card";        // adds Card
import { Input, Select, Textarea } from "@/components/ui/input";   // adds Input and Textarea
import { OpenLink } from "@/components/ui/open-link";
import { count, eventTime, listOf } from "@/lib/format";

/** "10 minutes before", "1 hour before", "1 day before". */
function reminderText(minutes: number) {
  if (minutes % 1440 === 0) return `${count(minutes / 1440, "day")} before`;
  if (minutes % 60 === 0) return `${count(minutes / 60, "hour")} before`;
  return `${count(minutes, "minute")} before`;
}
```

### 3. Check the encoding

The uncommitted copy of this file had a byte order mark and characters saved in the wrong encoding: "Â·" where "·" was meant, "Ã—" for "×", and "â€“" for "–", including on lines that were already on `main`. They were repaired before it was committed. To make sure none are left anywhere:

```sh
rg -n "Ã|Â|â€" src
```

This should print nothing.

### After the merge

A follow-up commit changed what the update flow tells people, and where. Its state, handlers and calls to Supabase are as `main` had them.

- Messages about a change appear inside "Change an event", under the form or the review card, instead of at the top of the panel. They have their own state, `updateError`, which is cleared when someone chooses another event, account or calendar, or cancels.
- The review card's heading says where the change stands: "Check the change before it's made", "Waiting for Google Calendar to confirm the change", "Google Calendar has the change" or "The change wasn't made".
- While Google Calendar hasn't confirmed a change, the card says so and offers Check again. It's no longer reported as an error as well.
- A change that was confirmed but never began now reads "The change wasn't made", with a message saying nothing was changed and to choose the event again. Before, the card was left with no buttons and no message. This happens when `calendar-action-execute` doesn't begin the action: for example, it can't read the action, or `begin_calendar_event_action` refuses it because the review has expired or write access has gone.
- `disconnect` asks with `confirmAction` instead of `window.confirm`, as the Gmail panel does.
- The panel's other messages have new wording, such as "Found 2 calendars. Choose one to see its events or share it."

## Things that changed behavior, on purpose

Tests or scripts on `main` that look for exact wording may need updating.

- Integrations has one page per app at `/integrations?app=notion|gmail|google-calendar|whatsapp`, and `/integrations` shows all four. Links from Home, Knowledge and the assistant go straight to the right app, using `#sync-conflicts` and `#task-sync` for Notion.
- Returning from Gmail or Google Calendar sign-in now shows a notice and opens that app's page. Notion already did this.
- Removing a Notion page, a Gmail conversation or a WhatsApp chat, disconnecting Notion or Gmail, and changing who manages an account now ask first, with `confirmAction`. Disconnecting Google Calendar already asked, and now uses `confirmAction` too.
- Changing who manages an account also refreshes the Gmail and Google Calendar lists, since the change stops that account's sharing.
- Most notices and errors on the Integrations page, and in the Gmail, Google Calendar and WhatsApp panels, have new wording. Stored error codes are turned into sentences by `problemText` in `src/integrations/integrations-model.ts`, and are never shown as codes.
- In the task sync form, the marker column is labeled "ProjectOS marker".
- Pages load when they're first opened (`lazy` in `src/App.tsx`), so the build makes many small chunks instead of one bundle. Compared with `main` at `2a15240`, the entry chunk that every visit downloads first is a third smaller (155 kB gzipped, down from 230 kB), and each page then adds chunks of under 30 kB gzipped. All the JavaScript together is about 280 kB larger before compression: Radix dialogs, menus and tooltips (about 85 kB), `tailwind-merge` (30 kB), the landing page, and the new components. Compare builds with `VITE_SUPABASE_URL` and a key set: without them the minifier drops the Supabase client, and the bundle looks about 220 kB smaller than it is.

## Problems found along the way, not fixed here

These are in logic or configuration this branch doesn't own.

1. **"Add all pages" fails.** In `setUpAllNotionKnowledge` (`src/pages/integrations-page.tsx`), `resource` is not defined, so the button throws. This is also the case on `main`. The likely fix is `const connectionId = activeKnowledgeConnectionId;`. It's the only error `npx tsc -p tsconfig.app.json --noEmit` reports.
2. **`npm run typecheck` and `npm run build` don't type-check anything.** The root `tsconfig.json` has `"files": []` and only references the other configs, so plain `tsc` finds nothing to check. Use `tsc -b`, or `tsc -p tsconfig.app.json --noEmit`.
3. **Supabase redirect allow-list.** Sign-up, email confirmation and password reset redirect to `/`, to the page someone was invited to, and to `/update-password`. Make sure the project's Redirect URLs allow those paths, not only the site's root.
4. **README** still says members are managed in Settings. They're managed in Team now.
5. **Team page.** The branch for removing yourself is unreachable, because `remove_workspace_member` refuses to remove the caller. Leaving a workspace needs its own function if it's wanted.
6. **Gmail and Google Calendar panels** don't refresh the shared `["integration-connections"]` query after they connect or disconnect. The Integrations overview checks again whenever it's shown, so this only matters for code that reads that query in the meantime.
7. **Calendar event updates may not be deployed.** The previous session ended just after the update work passed its checks, so it isn't known whether migration `20261204001300_calendar_event_updates.sql` and the `calendar-action-update-plan` and `calendar-action-execute` functions reached Supabase. Until they do, "Review the change" fails. Deploy all three together, before or with the frontend.
8. **`plan_calendar_update_action` lets some missing values through.** Its checks compare `p_input ->> 'event_id'`, `'start_iso'` and `'end_iso'` with `!~`, which gives `NULL`, not `true`, when a value is missing. The edge function checks all three first, and the caller must already be able to write to the calendar, so this is defense in depth. Wrap them in `COALESCE` in a new migration, rather than editing one that may already be applied.
9. **Two files share one name on Windows.** `main` tracks both `docs/IMPLEMENTATION_PROGRESS.md`, the current record, and `docs/implementation-progress.md`, an older report. On a case-insensitive file system, such as Windows or macOS by default, they're one file in a checkout, so writing either overwrites both. In the previous agent's checkout, a short note meant to replace the older report, pointing to the current record, now stands in for both, so the current record can't be read there. Git still has both. Keep one name, and point links that use the other at it.

## Checking the merge

```sh
npx tsc -p tsconfig.app.json --noEmit   # only problem 1 above should be reported
npx eslint src --max-warnings 0
npx vitest run
npm run build
npx playwright test e2e/sidebar-visibility.spec.ts
```

Then open `/integrations?app=google-calendar` in both themes and at phone width. Choose Show upcoming events, change an event, check the change, and confirm it.
