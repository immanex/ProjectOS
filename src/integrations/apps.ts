import type { ComponentType } from "react";
import { GmailLogo, GoogleCalendarLogo, NotionLogo, WhatsAppLogo } from "@/components/brand/app-logos";
import type { StatusTone } from "@/components/ui/status";

export type AppId = "notion" | "gmail" | "google-calendar" | "whatsapp";

export type ConnectedAppDefinition = {
  id: AppId;
  name: string;
  logo: ComponentType<{ className?: string }>;
  /** As stored in integration_connections.provider. WhatsApp has no account to connect, only imported chats. */
  provider: string | null;
  /** One line on what connecting it gives you. */
  summary: string;
};

/** Every app people can use today. Add a new one here only once it works from start to finish. */
export const apps: ConnectedAppDefinition[] = [
  { id: "notion", name: "Notion", logo: NotionLogo, provider: "notion", summary: "Ask about the pages and databases you choose. Create tasks in them too." },
  { id: "gmail", name: "Gmail", logo: GmailLogo, provider: "gmail", summary: "Bring in the email conversations you pick. Nothing else is stored." },
  { id: "google-calendar", name: "Google Calendar", logo: GoogleCalendarLogo, provider: "google_calendar", summary: "See what's coming up, find free time and schedule meetings." },
  { id: "whatsapp", name: "WhatsApp", logo: WhatsAppLogo, provider: null, summary: "Import a chat you've exported, so its details can be found again." },
];

export function appById(id: AppId): ConnectedAppDefinition {
  return apps.find((app) => app.id === id)!;
}

export function isAppId(value: string | null): value is AppId {
  return apps.some((app) => app.id === value);
}

export type AppConnection = "connected" | "attention" | "none";
export type AppConnections = Record<AppId, AppConnection>;

/** An app counts as connected when any account you can see works, and needs attention when the only ones are broken. */
export function readConnections(rows: { provider: string; status: string }[], importedChats: number): AppConnections {
  const result = {} as AppConnections;
  for (const app of apps) {
    const statuses = rows.filter((row) => row.provider === app.provider).map((row) => row.status);
    result[app.id] = app.provider === null ? (importedChats > 0 ? "connected" : "none")
      : statuses.includes("connected") ? "connected"
        : statuses.includes("error") ? "attention" : "none";
  }
  return result;
}

/** An app's connection as a status: a dot and plain words. */
export function connectionStatus(app: AppId, connection: AppConnection): { tone: StatusTone; label: string } {
  // WhatsApp has no account to connect, only chats someone has imported.
  if (app === "whatsapp") return connection === "connected" ? { tone: "success", label: "Chats imported" } : { tone: "neutral", label: "No chats yet" };
  switch (connection) {
    case "connected": return { tone: "success", label: "Connected" };
    case "attention": return { tone: "danger", label: "Needs reconnecting" };
    case "none": return { tone: "neutral", label: "Not connected" };
  }
}
