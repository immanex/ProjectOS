import type { ComponentType } from "react";
import { Blocks, BookOpenText, History, House, Settings, UsersRound } from "lucide-react";
import { AssistantIcon } from "@/components/brand/assistant-icon";

export type NavigationItem = { to: string; label: string; icon: ComponentType<{ className?: string }>; end?: boolean };

/** The workspace's main places, shared by the sidebar and the product shown on the landing page. */
export const workspaceNavigation: NavigationItem[] = [
  { to: "/", label: "Home", icon: House, end: true },
  { to: "/assistant", label: "AI Assistant", icon: AssistantIcon },
  { to: "/knowledge", label: "Knowledge", icon: BookOpenText },
  { to: "/integrations", label: "Integrations", icon: Blocks },
  { to: "/activity", label: "Activity", icon: History },
  { to: "/team", label: "Team", icon: UsersRound },
  { to: "/settings", label: "Settings", icon: Settings },
];
