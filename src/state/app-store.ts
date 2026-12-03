import { create } from "zustand";

type AppState = {
  activeWorkspaceId: string | null;
  setActiveWorkspaceId: (workspaceId: string | null) => void;
  clearSession: () => void;
};

export const useAppStore = create<AppState>((set) => ({
  activeWorkspaceId: null,
  setActiveWorkspaceId: (activeWorkspaceId) => set({ activeWorkspaceId }),
  clearSession: () => set({ activeWorkspaceId: null }),
}));
