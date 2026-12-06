import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { MetaList } from "@/components/ui/meta-list";
import { Skeleton } from "@/components/ui/states";
import { Status } from "@/components/ui/status";
import { AppTile } from "./app-view";
import { apps, connectionStatus, type AppId } from "./apps";
import { useAppConnections } from "./use-app-connections";

type AppGalleryProps = {
  workspaceId: string | null;
  /** Things that need doing in an app, such as tasks to resolve, shown under its description. */
  notes?: Partial<Record<AppId, string[]>>;
};

/** Every app ProjectOS works with, whether it's connected, and the way in to each. */
export function AppGallery({ workspaceId, notes = {} }: AppGalleryProps) {
  // Mounted each time the overview is shown, so it checks again after changes made on an app's own page.
  const { data, isPending, isError, isFetching, refetch } = useAppConnections(workspaceId);

  return (
    <>
      {isError && (
        <p className="mb-4 text-13 text-muted-foreground">
          Couldn't check which apps are connected. <Button loading={isFetching} onClick={() => void refetch()} variant="link">Try again</Button>
        </p>
      )}
      <ul className="grid gap-4 sm:grid-cols-2">
        {apps.map((app) => {
          const status = data ? connectionStatus(app.id, data[app.id]) : null;
          // Until it's known whether an app is connected, say nothing that might turn out wrong.
          const next = !data ? "Open" : data[app.id] === "connected" ? "Manage" : data[app.id] === "attention" ? "Reconnect" : app.id === "whatsapp" ? "Import a chat" : "Set up";
          const appNotes = notes[app.id] ?? [];
          return (
            <li className="relative flex flex-col rounded-xl border bg-card p-5 shadow-xs transition-[border-color,box-shadow] hover:border-border-strong hover:shadow-sm has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/20" key={app.id}>
              <div className="flex items-start justify-between gap-3">
                <AppTile app={app.id} />
                {status ? <Status tone={status.tone}>{status.label}</Status> : isPending ? <Skeleton className="mt-1 h-4 w-24" /> : null}
              </div>
              <h2 className="mt-4 text-15 font-semibold tracking-[-0.01em]">{app.name}</h2>
              <p className="mt-1 text-13 text-pretty text-muted-foreground">{app.summary}</p>
              {appNotes.length > 0 && (
                <MetaList className="mt-3 text-13 font-medium text-warning">
                  {appNotes.map((note) => <span key={note}>{note}</span>)}
                </MetaList>
              )}
              <Link
                className="mt-auto inline-flex items-center gap-1 self-start rounded-sm pt-4 text-13 font-semibold text-brand outline-none after:absolute after:inset-0 after:rounded-xl hover:underline"
                to={`/integrations?app=${app.id}`}
              >
                {next}
                <span className="sr-only"> {app.name}</span>
                <ArrowRight aria-hidden="true" className="size-3.5" />
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
