import { Children, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { MetaList } from "@/components/ui/meta-list";
import { cn } from "@/lib/cn";
import { appById, type AppId } from "./apps";

/* The pieces every app's page in Integrations is made of, so Notion, Gmail, Google Calendar and WhatsApp read alike. */

/** Extra controls for one connected account, such as who manages it, from the page that shows an app's panel. */
export type AccountControls = (connectionId: string) => ReactNode;

const tiles = { sm: "size-9 rounded-lg [&_svg]:size-4.5", md: "size-10 rounded-xl [&_svg]:size-5", lg: "size-12 rounded-xl [&_svg]:size-6" } as const;

/** An app's logo on a tile, or any icon in its place, such as a Notion database. */
export function AppTile({ app, icon, size = "md", className }: { app?: AppId; icon?: ReactNode; size?: keyof typeof tiles; className?: string }) {
  const Logo = app ? appById(app).logo : null;
  return (
    <span aria-hidden="true" className={cn("grid shrink-0 place-items-center border bg-card text-muted-foreground shadow-xs", tiles[size], className)}>
      {Logo ? <Logo /> : icon}
    </span>
  );
}

/** The top of one app's page, with the way back to all of them. */
export function AppHeader({ app }: { app: AppId }) {
  const { name, summary } = appById(app);
  return (
    <header className="mb-8">
      <Link className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 text-13 font-medium text-muted-foreground transition-colors hover:text-foreground" to="/integrations">
        <ChevronLeft aria-hidden="true" className="size-4" />Integrations
      </Link>
      <div className="mt-4 flex items-start gap-4">
        <AppTile app={app} size="lg" />
        <div className="min-w-0 max-w-2xl">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.025em] sm:text-[1.75rem]">{name}</h1>
          <p className="mt-1.5 text-sm text-pretty text-muted-foreground sm:text-15">{summary}</p>
        </div>
      </div>
    </header>
  );
}

type RowProps = {
  tile: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** Under the facts, for a problem or a next step. */
  note?: ReactNode;
  /** Buttons and links, opposite the title on wide screens and under it on phones. */
  actions?: ReactNode;
  /** The full width of the row, under everything else: progress, or a message about the last thing done. */
  children?: ReactNode;
  className?: string;
};

/** One account, page, conversation or chat in a List. */
export function ItemRow({ tile, title, meta, note, actions, children, className }: RowProps) {
  return (
    <li className={cn("flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-5", className)}>
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
        {tile}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium wrap-anywhere">{title}</p>
          {meta && <MetaList className="mt-0.5 text-13 text-muted-foreground">{meta}</MetaList>}
          {note && <div className="mt-1 text-13 text-pretty text-muted-foreground">{note}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 max-sm:basis-full max-sm:pl-12">{actions}</div>}
      {/* Children are often a list of maybe-nothing, so check something is actually there before making room. */}
      {Children.toArray(children).length > 0 && <div className="min-w-0 basis-full space-y-2 pl-12">{children}</div>}
    </li>
  );
}
