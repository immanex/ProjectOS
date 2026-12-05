import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { List, Section } from "@/components/ui/card";
import { SkeletonList } from "@/components/ui/states";
import { Status, type StatusTone } from "@/components/ui/status";
import { apps, type AppConnection, type AppId } from "@/integrations/apps";
import { useAppConnections } from "@/integrations/use-app-connections";

function describe(app: AppId, connection: AppConnection): { tone: StatusTone; label: string } {
  // WhatsApp has no account to connect, only chats someone has imported.
  if (app === "whatsapp") return connection === "connected" ? { tone: "success", label: "Chats imported" } : { tone: "neutral", label: "No chats yet" };
  switch (connection) {
    case "connected": return { tone: "success", label: "Connected" };
    case "attention": return { tone: "warning", label: "Needs attention" };
    case "none": return { tone: "neutral", label: "Not connected" };
  }
}

/** Which of your apps ProjectOS can work with. Connecting and managing them happens on the Integrations page. */
export function AppList({ workspaceId }: { workspaceId: string }) {
  const { data, isLoading, isError, isFetching, refetch } = useAppConnections(workspaceId);
  return (
    <Section action={<Link className="rounded-sm text-13 font-semibold text-brand hover:underline" to="/integrations">Manage</Link>} title="Connected apps">
      {isLoading ? (
        <SkeletonList label="Checking your apps" rows={2} />
      ) : isError || !data ? (
        <p className="text-13 text-muted-foreground">
          Your apps couldn't be checked. <Button loading={isFetching} onClick={() => void refetch()} variant="link">Try again</Button>
        </p>
      ) : (
        <List>
          {apps.map(({ id, name, logo: Logo }) => {
            const { tone, label } = describe(id, data[id]);
            return (
              <li className="flex items-center gap-3 px-4 py-3" key={id}>
                <Logo className="size-5 shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
                <Status className="shrink-0" tone={tone}>{label}</Status>
              </li>
            );
          })}
        </List>
      )}
    </Section>
  );
}
