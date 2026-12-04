import { useState, type ReactNode } from "react";
import { BookOpenText, Ellipsis, Pencil, Plus, Trash2 } from "lucide-react";
import { GoogleCalendarLogo, NotionLogo, WhatsAppLogo } from "@/components/brand/app-logos";
import { Logo, LogoMark } from "@/components/brand/logo";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { List, ListRow, Section } from "@/components/ui/card";
import { confirmAction } from "@/components/ui/confirm";
import { ConfirmHost } from "@/components/ui/confirm-host";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Checkbox, Input, SearchInput, Select, Textarea } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { PageHeader } from "@/components/ui/page-header";
import { Segmented } from "@/components/ui/segmented";
import { EmptyState, ErrorState, LoadingLine, SkeletonList } from "@/components/ui/states";
import { Badge, Status } from "@/components/ui/status";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { ThemeMenu, ThemePicker } from "@/theme/theme-controls";

const surfaces = ["bg-background", "bg-sidebar", "bg-muted", "bg-card", "bg-secondary", "bg-accent", "bg-accent-strong", "bg-primary"];
const textStyles = ["text-foreground", "text-muted-foreground", "text-subtle-foreground", "text-brand", "text-success", "text-warning", "text-danger", "text-info"];

function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

/** Development-only reference for the design system, served at /design. Not part of the production build. */
export default function DesignSystemPage() {
  const [filter, setFilter] = useState("all");
  return (
    <main className="mx-auto max-w-5xl space-y-12 px-6 py-12">
      <PageHeader actions={<ThemeMenu />} description="Every primitive, in the current theme. The rules for using them are in docs/DESIGN_SYSTEM.md." title="Design system" />

      <Section title="Brand">
        <div className="flex flex-wrap items-center gap-8">
          <Logo className="text-3xl" />
          <Logo />
          <LogoMark className="h-12" />
          <LogoMark className="h-8" tone="mono" />
          <span className="rounded-xl bg-brand-gradient px-5 py-4"><Logo tone="onBrand" /></span>
          <NotionLogo className="size-7" /><GoogleCalendarLogo className="size-7" /><WhatsAppLogo className="size-7" />
        </div>
      </Section>

      <Section title="Type">
        <div className="space-y-3">
          <p className="text-5xl font-semibold tracking-[-0.04em]">Connected and understood</p>
          <p className="text-2xl font-semibold tracking-[-0.025em]">Page title, 28 on desktop</p>
          <p className="text-15 font-semibold">Section title, 15 semibold</p>
          <p className="text-15 text-muted-foreground">Reading text, 15. Used for answers and longer explanations.</p>
          <p>Interface text, 14. Labels and buttons use 13 or 14.</p>
          <p className="text-xs text-subtle-foreground">Metadata, 12. Updated 11 March at 09:30.</p>
        </div>
      </Section>

      <Section title="Colour">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{surfaces.map((name) => <div className="rounded-lg border p-1.5 text-xs" key={name}><div className={`h-12 rounded ${name}`} /><p className="px-1 pt-1.5">{name}</p></div>)}</div>
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 font-medium">{textStyles.map((name) => <span className={name} key={name}>{name}</span>)}</div>
      </Section>

      <Section title="Buttons">
        <div className="space-y-4">
          <Row><Button>Save changes</Button><Button variant="secondary">Secondary</Button><Button variant="outline">Outline</Button><Button variant="ghost">Ghost</Button><Button variant="danger">Remove</Button><Button variant="danger-quiet">Disconnect</Button><Button variant="link">Link</Button></Row>
          <Row><Button size="lg">Get started</Button><Button size="sm"><Plus aria-hidden="true" />Small</Button><Button loading>Saving</Button><Button disabled>Disabled</Button><Tooltip content="Edit project"><Button aria-label="Edit project" size="icon" variant="outline"><Pencil aria-hidden="true" /></Button></Tooltip></Row>
        </div>
      </Section>

      <Section title="Forms">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field hint="We only use this to sign you in." label="Email">{(control) => <Input {...control} placeholder="ama@harbourcoffee.com" />}</Field>
          <Field error="Enter a valid email address." label="Email with an error">{(control) => <Input {...control} defaultValue="ama@harbour" />}</Field>
          <Field label="Audience">{(control) => <Select {...control}><option>Everyone in the workspace</option><option>Riverside opening</option></Select>}</Field>
          <Field label="Search knowledge">{(control) => <SearchInput {...control} placeholder="Search documents and chats" />}</Field>
          <Field label="Notes" optional>{(control) => <Textarea {...control} placeholder="What should the team know?" />}</Field>
          <div className="space-y-4 pt-6"><label className="flex items-center gap-2.5"><Checkbox defaultChecked />Include linked pages</label><Segmented label="Filter" onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "open", label: "Open" }, { value: "done", label: "Done" }]} value={filter} /></div>
        </div>
      </Section>

      <Section title="Overlays">
        <Row>
          <Dialog>
            <DialogTrigger asChild><Button variant="outline">Open dialog</Button></DialogTrigger>
            <DialogContent description="Only people you choose will see it." footer={<><DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose><Button>Create project</Button></>} title="Create a project">
              <Field label="Project name">{(control) => <Input {...control} placeholder="Riverside opening" />}</Field>
            </DialogContent>
          </Dialog>
          <Button onClick={() => void confirmAction({ title: "Remove this page?", description: "It will stop appearing in search and AI answers. The page stays in Notion.", confirmLabel: "Remove page", tone: "danger" })} variant="outline">Open confirmation</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button aria-label="More actions" size="icon" variant="outline"><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Riverside opening</DropdownMenuLabel>
              <DropdownMenuItem><Pencil aria-hidden="true" />Edit project</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem tone="danger"><Trash2 aria-hidden="true" />Delete project</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </Row>
        <ConfirmHost />
      </Section>

      <Section title="Lists, tables and status">
        <div className="grid gap-6 lg:grid-cols-2">
          <List>
            <ListRow className="flex items-center gap-3"><Avatar name="Ama Mensah" /><div className="flex-1"><p className="font-medium">Ama Mensah</p><Status tone="success">Active</Status></div><Badge tone="brand">Owner</Badge></ListRow>
            <ListRow className="flex items-center gap-3"><Avatar name="Tomas Lind" /><div className="flex-1"><p className="font-medium">Tomas Lind</p><Status tone="warning">Needs approval</Status></div></ListRow>
            <ListRow className="flex items-center gap-3"><Avatar name="priya@harbourcoffee.com" /><div className="flex-1"><p className="font-medium">Priya</p><Status tone="neutral">Not connected</Status></div></ListRow>
          </List>
          <Table>
            <TableHead><TableRow><TableHeader>Document</TableHeader><TableHeader>Status</TableHeader><TableHeader className="text-right">Updated</TableHeader></TableRow></TableHead>
            <TableBody>
              <TableRow><TableCell className="font-medium">Opening checklist</TableCell><TableCell><Status tone="success">Ready</Status></TableCell><TableCell className="text-right text-muted-foreground tabular-nums">11 Mar</TableCell></TableRow>
              <TableRow><TableCell className="font-medium">Fit-out crew chat</TableCell><TableCell><Status pulse tone="brand">Reading</Status></TableCell><TableCell className="text-right text-muted-foreground tabular-nums">9 Mar</TableCell></TableRow>
            </TableBody>
          </Table>
        </div>
      </Section>

      <Section title="Messages and states">
        <div className="space-y-3">
          <Notice tone="info">Indexing continues in the background. You can leave this page.</Notice>
          <Notice onDismiss={() => undefined} tone="success">Google Calendar is connected.</Notice>
          <Notice tone="warning" title="This event overlaps with another">Counter installation is already booked from 09:00 to 12:00.</Notice>
          <Notice tone="danger">The event was not created. Check your Google connection, then try again.</Notice>
          <LoadingLine>Reading 12 pages</LoadingLine>
        </div>
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <EmptyState action={<Button><Plus aria-hidden="true" />Connect an app</Button>} icon={<BookOpenText />} title="No knowledge yet">Connect Notion or import a chat, and its contents become searchable here.</EmptyState>
          <ErrorState onRetry={() => undefined} title="Projects did not load" />
          <SkeletonList />
        </div>
      </Section>

      <Section title="Theme"><ThemePicker /></Section>
    </main>
  );
}
