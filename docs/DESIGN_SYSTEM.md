# ProjectOS design system

How ProjectOS screens are put together: the tokens, the components, and the few rules that keep every page looking and reading the same. Read this before building or changing a screen.

To see every component in both themes, run the app in development (`npm run dev`) and open `/design`. That page exists only in development builds.

## The short version

- Use the components in `src/components/ui` before writing markup of your own.
- Use semantic color utilities (`bg-card`, `text-muted-foreground`, `border-border`). Raw color values belong only in `src/styles/tokens.css`.
- Light is the default theme. Check every screen in light and dark, and at 390px wide.
- Status is a dot plus words (`Status`), not a colored pill.
- Every list, form and request has a loading, empty, error and success state.
- Write plain US English: short sentences, no uppercase labels, no emoji, no error codes.

## Where things live

| Path | What it holds |
| --- | --- |
| `src/styles/tokens.css` | Every color, gradient and shadow, for both themes, plus the Tailwind theme that exposes them |
| `src/styles/base.css` | Base element styles, focus ring, reduced motion, and the gradient utilities |
| `src/components/ui/` | Interface components: buttons, fields, lists, notices, dialogs, states |
| `src/components/brand/` | Logo, strand mark and field, app logos, assistant icon, the centered auth page |
| `src/theme/` | Theme preference: light, dark or system, saved in `localStorage` as `projectos-theme` |
| `src/integrations/app-view.tsx` | Rows and tiles shared by the Integrations pages |
| `src/layouts/navigation.ts` | The workspace's main places, shared by the sidebar and the landing page's product preview |
| `src/dev/design-system-page.tsx` | The living reference at `/design`, in development builds only |

## Color

Each token has a light and a dark value, so one class works in both themes. Pick by role, never by how a color looks.

**Surfaces, from the page upwards:** `bg-background` (the page), `bg-sidebar`, `bg-muted` (quiet fills, hover), `bg-card` (cards, lists, inputs), `bg-popover` (menus, dialogs).

**Text:**

- `text-foreground` for body text and titles.
- `text-muted-foreground` for descriptions and metadata.
- `text-subtle-foreground` for placeholders and the least important details.

All three pass WCAG AA on every surface, including `bg-accent`.

**Brand:**

- `bg-primary`: main actions. The primary button adds `bg-primary-gradient`.
- `text-brand`: links and brand-colored icons.
- `bg-accent` with `text-accent-foreground`: selected navigation and soft highlights. `bg-accent-strong` is its stronger step.
- `bg-secondary`: quiet buttons and hover states.

**Lines:**

- `border-border` is the default and is already applied to every element.
- `border-border-strong` is for outlined buttons and dashed empty boxes.
- `border-input` is for form controls.
- `ring-ring` is the focus color.

**Status:** `success`, `warning`, `danger` and `info`. Each has:

- a text color (`text-success`)
- a soft fill (`bg-success-soft`)
- a line for the edge of that fill (`border-success-line`)

`danger-solid` fills destructive buttons.

**Tints:** `tint-violet`, `tint-green`, `tint-amber`, `tint-rose` and `tint-blue`, each with an `-ink` text color. They tell people and files apart (avatars, file types) and carry no meaning.

**Brand ramp:** `brand-50` to `brand-950` is fixed across themes. Use it only for illustration, such as the landing page, never for interface state.

**Project colors** are data that people choose. They're stored as hex values in `src/projects/project-colors.ts`, and those values must never change. Draw them with `ProjectDot`, always next to the project's name.

### Gradients and shadows

Gradients are for the brand, not decoration:

- `bg-brand-gradient` for the logomark and brand tiles.
- `bg-primary-gradient` for primary buttons.
- `bg-brand-panel` for the auth side panel and other large brand surfaces.

Use at most one gradient element in a view, apart from buttons.

Shadows are tinted with the ink color: `shadow-xs` for cards, lists and inputs, `shadow-sm` on hover, `shadow-md` for menus, `shadow-lg` for dialogs. `shadow-primary` belongs to the primary button.

## Typography

The typeface is Schibsted Grotesk, with a metric-matched Arial fallback so text doesn't jump when the font loads.

| Use | Classes |
| --- | --- |
| Page title (`h1`, through `PageHeader`) | `text-2xl sm:text-[1.75rem] font-semibold tracking-[-0.025em]` |
| Section title (`h2`, through `Section`) | `text-15 font-semibold tracking-[-0.01em]` |
| Row and card titles | `text-sm font-medium` |
| Body and controls | `text-sm` (the body default) |
| Descriptions and metadata | `text-13 text-muted-foreground` |
| Comfortable reading, such as page descriptions | `text-15` |

`text-13` and `text-15` are the two steps added to Tailwind's scale. Headings balance their lines automatically. Use `text-pretty` on paragraphs, and keep long text under about 70 characters a line (`max-w-[70ch]`).

## Themes

- Light is the default. People can choose light, dark or system with `ThemeMenu` (in the sidebar and the site footer) or `ThemePicker` (in Settings).
- The choice is saved in `localStorage` as `projectos-theme`. An inline script in `index.html` applies it before first paint, so keep that script in step with `src/theme/theme.ts`.
- The theme is set as `data-theme` on `<html>`. The `dark:` variant follows it, but needing `dark:` usually means a token is missing. Add the token to both themes in `tokens.css` instead.

## Layout

- **`Page`** sets the gutter and measure. Widths are `default` (64rem), `narrow` (48rem) and `wide` (72rem).
- **`PageHeader`** takes a `title`, an optional `description`, `actions` beside the title, and a `back` link above it.
- **`Section`** is a titled part of a page, with an optional `description` and an `action` beside the title. Separate sections with `space-y-12`. Use `headingLevel={3}` inside another section.
- **`List`** is a bordered list of rows. Use `ListRow` for a simple row, or `ItemRow` (below) for a row with a tile, title, metadata and actions.
- **`Card`** is a bordered panel. Use one only when content needs a boundary, such as a form or a comparison. Don't nest cards.

Prefer one list to many cards. Rows line up on a 48px indent (`pl-12`): the tile is 36px wide plus a 12px gap, so notes, controls and progress under a row start where its title does.

## Components

### Actions

**`Button`**

| Variant | Use |
| --- | --- |
| `primary` | The one main action in a view |
| `outline` | Other actions |
| `secondary` | Quiet actions |
| `ghost` | Actions in rows and toolbars |
| `danger` | Confirming a destructive action |
| `danger-quiet` | A destructive action before it's confirmed |
| `link` | An action written into a sentence |
| `onBrand` | A button on a brand gradient |

- Sizes are `sm`, `md`, `lg`, `icon-sm` and `icon`. On touch screens, `md` and `icon` grow to 40px.
- `loading` shows a spinner and blocks presses. Keep the label the same while it loads, and hide the button's own icon so there aren't two.
- Icon-only buttons need an `aria-label`. Add a `Tooltip` when the icon isn't obvious.
- For a link that looks like a button, use `className={buttonVariants({ variant: "outline" })}` on the `Link`, or `asChild`.

**`OpenLink`** is the "Open ↗" link to an item in another app. It is labeled "Open <title> in <app>" for screen readers.

**`CopyButton`** copies text and confirms it was copied.

**`DropdownMenu`** is for a row's secondary actions behind a "More" button: `DropdownMenuItem`, `DropdownMenuSeparator` and `DropdownMenuLabel`. Mark destructive items with `tone="danger"`, and put them last after a separator.

**`confirmAction({ title, description, confirmLabel, tone })`** asks before anything destructive or hard to undo and returns `Promise<boolean>`.

- Name the outcome in the title, as a question: "Remove this chat from ProjectOS?"
- Say what happens and what doesn't in the description: "Nothing changes in WhatsApp."
- Use the verb as the button label.

### Forms

**`Field`** labels a control and connects its hint and error. Its child is a function, so the ids reach the control:

```tsx
<Field label="Chat name" hint="Shown to everyone who can ask about it." error={errors.title}>
  {(control) => <Input {...control} value={title} onChange={…} />}
</Field>
```

The controls:

- `Input`
- `SearchInput`: give it an `aria-label` and put it in a `role="search"` form.
- `Textarea`
- `Select`: a native select. It keeps the platform picker on phones and has `controlSize="sm"` for rows.
- `Switch`
- `Checkbox`
- `PasswordInput`
- `Segmented`: a small set of mutually exclusive views or filters.

Rules:

- Labels sit above controls.
- Mark optional fields with `optional`, rather than required ones.
- Put a problem with one field in its `error`, and a problem with the whole form in a `Notice`.

### Feedback and status

**`Status`** is a dot and words, such as "● Connected". Its tones are `success`, `warning`, `danger`, `info`, `brand` and `neutral`. Use `pulse` while something is in progress. **`Badge`** is a pill for the single state on a row that has to stand out. Use it rarely.

**`Notice`** is a message in the flow of the page. Its tones are `info`, `success`, `warning`, `danger` and `neutral`. Danger notices are announced at once (`role="alert"`) and the others politely (`role="status"`). It takes an optional `title`, an `action` button, and `onDismiss`. Put a notice next to what it's about, not at the top of the page, unless it's about the whole page.

**`MetaList`** separates short facts with middle dots, such as "412 messages · Only you · Imported 2 days ago". Never type the separators yourself.

**`TimeAgo`** shows relative time with the full date on hover.

**`AccessLabel`** (in `src/knowledge/`) shows who can ask about a source, with an icon.

### Loading, empty and error states

| State | Use |
| --- | --- |
| `SkeletonList`, `Skeleton` | Content whose shape is known. Give it a `label` for screen readers. |
| `PageSkeleton`, `PageLoading` | A whole page before anything is known |
| `LoadingLine` | Waiting for something small, with a spinner and words |
| `EmptyState` | Nothing here yet: an icon, a title, a sentence on what will appear and how, and usually one action |
| `ErrorState` | A request failed: says what didn't load and offers "Try again" through `onRetry` |

For a section that is empty but needs no call to action, use one line in a dashed box: `rounded-xl border border-dashed border-border-strong px-4 py-4 text-13 text-muted-foreground`.

### Overlays

- `Dialog` (`DialogContent` sizes `sm`, `md`, `lg`) is for short tasks that need focus.
- `Sheet` slides in from the side for navigation on phones.
- `Tooltip` is for brief labels on icon buttons. It must never hold information found nowhere else, because touch users never see it.

### People and brand

- `Avatar` shows initials on a tint chosen from the name. Sizes are `xs`, `sm`, `md` and `lg`.
- `Logo` and `LogoMark` are the wordmark and mark. `StrandMark` and `StrandField` are the brand's strand graphics, used only on the landing and auth pages.
- `NotionLogo`, `GmailLogo`, `GoogleCalendarLogo` and `WhatsAppLogo` are the recognizable app marks, and `AssistantIcon` is the assistant's own icon.
- `CenteredPage` is the layout for pages with a single message, such as an error, a connection in progress, or an invitation.

### Integrations pieces

These live in `src/integrations/` and are reusable for any connected app:

- `AppTile` is an app's logo, or any icon, on a bordered tile. Sizes are `sm`, `md` and `lg`.
- `AppHeader` is the top of one app's page, with the way back to Integrations.
- `ItemRow` is one account, page, conversation or chat in a `List`. It takes:
  - `tile` and `title`
  - `meta`, shown in a `MetaList`
  - `note`, for a problem or next step
  - `actions`, which sit beside the title on wide screens and under it on phones
  - `children`, which take the full width under everything else, for controls or progress

  Empty children take no space.
- `AppGallery` is the grid of apps with their connection state.
- `CalendarAgenda` is one calendar's upcoming events and busy times.

## Icons

- Use Lucide icons only. The stroke is set to 1.75 globally to match the text weight.
- Size icons to the text beside them: `size-4` in buttons and rows, `size-5` for section-level icons. Large icons belong only in empty states.
- Decorative icons get `aria-hidden="true"`. An icon that carries meaning needs words next to it or an `aria-label`.

## Accessibility

- Every control has a visible label, or an `aria-label` when its purpose is clear from the layout (row actions, search boxes). Labels for row actions name the item: "More for Fit counters".
- Focus is always visible (`:focus-visible` uses the ring color).
- A layout with navigation before its content starts with `SkipLink`, and its `main` takes `id="main"` and `tabIndex={-1}` so focus moves there, not just the scroll position. The workspace layout and the landing page both do this.
- Announce changes: `Notice` handles its own role. Progress text uses `role="status"`.
- Touch targets grow on coarse pointers (`pointer-coarse:`). Don't fix heights below 32px for anything clickable.
- Motion is short, and turned off entirely under `prefers-reduced-motion`.
- Check new screens with axe in both themes, at 1440px and 390px wide.

## Responsive design

Design at 390px and 1440px, and check 768px.

- Row actions drop under the title on phones (`max-sm:basis-full max-sm:pl-12`).
- A select in a row grows to fill the line (`max-sm:flex-1`).
- Page headers wrap their actions under the title.
- Nothing may scroll sideways.

## Writing

- Plain US English, in sentence case. No uppercase eyebrows, no emoji, no exclamation marks.
- Say what happened and what to do next: "Couldn't remove the chat. Try again." Never show error codes or raw messages from a server. Map them to sentences, as `problemText` in `src/integrations/integrations-model.ts` does.
- Talk about what people can do, not how the system works: "Who can ask about it", not "Audience".
- Don't end a sentence with a name someone typed, since it may end in its own punctuation. Put the name earlier, or in quotes.
- Counts read naturally: use `count(n, "message")` from `src/lib/format.ts`. Join lists with `listOf`, which follows the reader's locale.
- Format dates with the helpers in `src/lib/format.ts` (`fullDate`, `eventTime`, `timeAgo`), never `toLocaleString()` directly.

## Before you ship a screen

- [ ] Only semantic color utilities. No hex values or arbitrary colors.
- [ ] Loading, empty, error and success states are all designed.
- [ ] Destructive actions ask first with `confirmAction`.
- [ ] Works in light and dark, at 390px and 1440px, with no sideways scrolling.
- [ ] Every control has a label. Keyboard focus is visible and in a sensible order.
- [ ] axe reports no violations in either theme.
- [ ] Copy follows the writing rules above.
