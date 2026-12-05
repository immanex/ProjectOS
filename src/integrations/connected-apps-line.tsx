import { Link } from "react-router-dom";
import { cn } from "@/lib/cn";
import { apps } from "./apps";
import { useAppConnections } from "./use-app-connections";

const list = (names: string[]) => new Intl.ListFormat(undefined, { type: "conjunction" }).format(names);

/** Which connected apps an answer can draw on, or a way to connect the first one. */
export function ConnectedAppsLine({ workspaceId, className }: { workspaceId: string | null; className?: string }) {
  const { data } = useAppConnections(workspaceId);
  if (!data) return <div className={cn("h-6", className)} />;
  const connected = apps.filter((app) => data[app.id] === "connected");
  if (connected.length === 0) {
    return (
      <p className={cn("text-13 text-muted-foreground", className)}>
        <Link className="rounded-sm font-semibold text-brand hover:underline" to="/integrations">Connect an app</Link> to ask about more than what's already in ProjectOS.
      </p>
    );
  }
  return (
    <p className={cn("flex items-center gap-2.5 text-13 text-muted-foreground", className)}>
      <span aria-hidden="true" className="flex items-center gap-2">{connected.map(({ id, logo: Logo }) => <Logo className="size-4.5" key={id} />)}</span>
      Also reads {list(connected.map((app) => app.name))}
    </p>
  );
}
