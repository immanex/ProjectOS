# ProjectOS Design System

This directory contains the design system components extracted from the ProjectOS MVP prototype. The visual system preserves the prototype's dark theme, spacing, and interaction patterns while removing all demo-only data behavior.

## Design Tokens

**Location**: `src/lib/design-tokens.ts`

All color values, spacing constants, border radii, and other design primitives are exported as TypeScript constants. These match the prototype's CSS custom properties exactly.

### Color System

The design uses a dark theme with the following key colors:

- **Background**: `#080d18` (app/body)
- **Sidebar**: `#0e1421` with `#243044` border
- **Top bar**: `#0c1220`
- **Panels/Cards**: `#121a29` (panel), `#182236` (card)
- **Primary accent**: `#8270ff` / `#7868f9` (buttons, logo, active states)
- **Text**: `#e9edf5` (primary), `#8c9ab4` (muted), `#9b8bff` (links/accent)

### Typography

- **Font**: Inter, 14px base
- **Hero title**: 29px, 800 weight, -1.1px letter-spacing
- **Eyebrows**: 11px, 800 weight, 2px letter-spacing, uppercase
- **Section labels**: 10px, 800 weight, 1.5px letter-spacing, uppercase

### Border Radius

- Cards: `14-15px`
- Modals: `17px`
- Buttons/Inputs: `9px`
- Tasks: `10px`
- Logomark: `10px`

### Layout

- **Sidebar width**: `252px`
- **Top bar min-height**: `76px`
- **Responsive breakpoints**: 
  - Mobile: `680px` (sidebar collapses)
  - Tablet: `1050px` (grid switches to single column)

## CSS Variables

**Location**: `src/styles.css`

All design tokens are available as CSS custom properties:

```css
:root {
  --color-bg: #080d18;
  --color-sidebar: #0e1421;
  --color-panel: #121a29;
  --color-accent: #8270ff;
  /* ... many more */
}
```

Use these variables in your styles to maintain consistency:

```css
.my-component {
  background: var(--color-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-panel);
}
```

## Components

### Layout Components

Located in `src/components/layout/`:

#### AppShell

The main application layout with sidebar + content area.

```tsx
import { AppShell, Sidebar, TopBar } from "@/components/layout";

<AppShell
  sidebar={<Sidebar navItems={...} projects={...} />}
  topBar={<TopBar breadcrumb={...} />}
>
  {/* Your page content */}
</AppShell>
```

**Props**:
- `sidebar`: ReactNode — Sidebar content
- `topBar`: ReactNode — Top bar content
- `children`: ReactNode — Main content area

**Features**:
- Flex layout: sidebar (252px) + main area
- Responsive: collapses at 680px
- No hardcoded data

#### Sidebar

Navigation sidebar with logo, nav items, project list, and profile section.

```tsx
<Sidebar
  navItems={[
    { label: "Overview", symbol: "◫", isActive: true, onClick: handleNav },
    { label: "My tasks", symbol: "☑", isActive: false, onClick: handleNav },
  ]}
  projects={[
    { id: "p1", name: "My Project", color: "#8170ff", onClick: handleProject }
  ]}
  profile={{
    initials: "JD",
    workspaceName: "My Workspace",
    subtitle: "Workspace owner"
  }}
  onCreateProject={handleCreate}
/>
```

**Props**:
- `navItems`: NavItem[] — Main navigation links
- `projects`: ProjectItem[] — Project list
- `profile?`: ProfileData — User/workspace info
- `onCreateProject?`: () => void — New project handler
- `bottomContent?`: ReactNode — Custom bottom section
- `mobileOpen?`: boolean — Mobile menu state
- `onToggleMobile?`: () => void — Mobile menu toggle

#### TopBar

Breadcrumb navigation bar.

```tsx
<TopBar
  breadcrumb={{ workspace: "My Workspace", page: "Overview" }}
  rightContent={<span className="pill">Admin</span>}
/>
```

**Props**:
- `breadcrumb`: Breadcrumb — Navigation context
- `rightContent?`: ReactNode — Right-side content

### UI Components

Located in `src/components/ui/`:

#### Button

Type-safe button component with variant system.

```tsx
import { Button } from "@/components/ui";

<Button variant="primary">Save</Button>
<Button variant="secondary">Cancel</Button>
<Button variant="ghost">Learn more</Button>
<Button variant="danger">Delete</Button>
<Button variant="small">Small action</Button>
```

**Props**:
- `variant?`: "primary" | "secondary" | "ghost" | "small" | "danger"
- All standard button HTML attributes

**Styling**:
- Primary: filled accent color (`#7868f9`)
- Secondary: dark fill with muted text (`#172137`)
- Ghost: transparent with subtle border
- Small: compact size
- Danger: dark red fill (`#3d1f2c`)

## Utility Classes

The CSS includes many utility classes from the prototype:

### Layout

```html
<div class="hero">...</div>
<div class="layout">...</div>
<div class="workspace">...</div>
<div class="stats">...</div>
```

### Components

```html
<div class="panel">
  <div class="panel-header">
    <h3>Panel Title</h3>
  </div>
  <div class="panel-body">
    <!-- Content -->
  </div>
</div>

<div class="stat">
  <div class="stat-label">Label <span class="stat-icon">◫</span></div>
  <div class="stat-value">42</div>
  <div class="stat-desc">Description</div>
</div>

<div class="task">
  <input type="checkbox" />
  <div class="grow">
    <div class="task-name">Task title</div>
    <div class="task-meta">
      <span>Assignee</span>
      <span class="tag priority-high">High</span>
    </div>
  </div>
</div>
```

### Typography

```html
<div class="eyebrow">SECTION LABEL</div>
<h1>Hero Title</h1>
<p class="sub">Subtitle text</p>
<p class="muted">Muted text</p>
<button class="linkbtn">Link button</button>
```

### Chat/Messages

```html
<div class="message">
  <div class="avatar">JD</div>
  <div class="bubble">
    <div class="by">John Doe</div>
    <div class="body">Message text</div>
  </div>
</div>

<div class="message self">
  <!-- Same structure, automatically styled as "you" -->
</div>
```

### AI Components

```html
<div class="ai-card">
  <div class="ai-head">✦ AI Assistant</div>
  <div class="ai-output">AI response text</div>
</div>

<button class="prompt-chip">Ask AI</button>
```

### Tabs

```html
<div class="tabs">
  <button class="tab on">Overview</button>
  <button class="tab">Tasks</button>
  <button class="tab">Decisions</button>
</div>
```

### Decision Log

```html
<div class="decision">
  <h4>Decision title</h4>
  <p>Decision details...</p>
  <small>Date recorded</small>
</div>
```

### Progress Bar

```html
<div class="track">
  <div class="fill" style="width: 60%"></div>
</div>
```

### Tags

```html
<span class="tag">Default</span>
<span class="tag priority-high">High</span>
<span class="tag priority-medium">Medium</span>
<span class="tag priority-low">Low</span>
```

### Pills

```html
<span class="pill">Role badge</span>
```

### Forms

```html
<input class="input" placeholder="Enter text..." />
<textarea class="input" rows="4"></textarea>
<select class="input">
  <option>Option 1</option>
</select>
```

### Modal

```html
<div class="modal-overlay">
  <div class="modal">
    <h2>Modal Title</h2>
    <p>Modal content...</p>
    <div class="modal-actions">
      <button class="btn secondary">Cancel</button>
      <button class="btn">Confirm</button>
    </div>
  </div>
</div>
```

### Empty States

```html
<div class="empty">
  No items yet. Create your first one!
</div>
```

### Notice

```html
<div class="notice">
  Important information or tip goes here.
</div>
```

## Example Usage

See `src/components/layout/AppShell.example.tsx` for a complete working example showing how to compose these components without hardcoded data.

## Constraints

✅ **What This Includes**:
- Complete visual design system from the prototype
- Type-safe React components
- CSS custom properties for all design tokens
- Responsive layout patterns
- All UI component styles

❌ **What This Excludes**:
- No localStorage persistence (use Supabase instead)
- No hardcoded user data, projects, or demo arrays
- No separate Node.js/Express backend files
- No demo state management

## Integration Notes

### With Existing WorkspaceLayout

The existing `WorkspaceLayout` component already implements similar patterns with Tailwind CSS classes. You can:

1. **Keep the existing layout** for authenticated views (it already works)
2. **Use these components** for unauthenticated views or standalone pages
3. **Gradually migrate** by replacing Tailwind classes with the prototype's CSS classes

### Design Token Usage

```tsx
import { colors, spacing, borderRadius } from "@/lib/design-tokens";

// In styled components or inline styles:
style={{
  background: colors.panel,
  borderRadius: borderRadius.panel,
  border: `1px solid ${colors.border}`
}}
```

### CSS Class Usage

```tsx
// Use the prototype's CSS classes directly:
<div className="panel">
  <div className="panel-header">
    <h3>Title</h3>
  </div>
  <div className="panel-body">
    <div className="stats">
      <div className="stat">...</div>
    </div>
  </div>
</div>
```

## Verification

Both `npm run typecheck` and `npm run build` pass successfully with these components.

The visual system is production-ready and can be integrated into the React app to match the prototype's design exactly.
