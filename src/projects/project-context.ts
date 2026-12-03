import { createContext, useContext } from "react";
import type { ProjectSummary } from "@/workspaces/workspace-context";

export type ProjectRecord = ProjectSummary & {
  start_date: string | null;
  deadline: string | null;
  creator_id: string;
};

export const ProjectScope = createContext<ProjectRecord | null>(null);

export function useProject(): ProjectRecord {
  const project = useContext(ProjectScope);
  if (!project) throw new Error("useProject must be used inside ProjectPage");
  return project;
}
