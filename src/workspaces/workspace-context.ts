import { createContext, useContext } from "react";

export type Workspace = {
  id: string;
  name: string;
  description: string | null;
  owner_id: string;
  assistant_disabled: boolean;
};

export type ProjectSummary = {
  id: string;
  workspace_id: string;
  name: string;
  description: string | null;
  color: string | null;
  status: "active" | "archived";
  visibility: "workspace-visible" | "private";
  /** Optional, so code that builds a summary by hand doesn't have to know it. */
  deadline?: string | null;
};

export type WorkspaceScopeValue = {
  workspaces: Workspace[];
  workspace: Workspace | null;
  workspaceId: string | null;
  projects: ProjectSummary[];
  role: "owner" | "admin" | "member" | null;
  loading: boolean;
  openProjectDialog: () => void;
};

export const WorkspaceScope = createContext<WorkspaceScopeValue | null>(null);

export function useWorkspace(): WorkspaceScopeValue {
  const value = useContext(WorkspaceScope);
  if (!value) throw new Error("useWorkspace must be used inside WorkspaceLayout");
  return value;
}
