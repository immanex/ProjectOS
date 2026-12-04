import { create } from "zustand";

export type ConfirmOptions = {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "default" | "danger";
};

type ConfirmRequest = ConfirmOptions & { resolve: (confirmed: boolean) => void };

type ConfirmState = {
  hosts: number;
  request: ConfirmRequest | null;
};

export const useConfirmStore = create<ConfirmState>(() => ({ hosts: 0, request: null }));

/** Resolves the open request and closes the dialog. */
export function settleConfirm(confirmed: boolean) {
  const { request } = useConfirmStore.getState();
  useConfirmStore.setState({ request: null });
  request?.resolve(confirmed);
}

/**
 * An awaitable replacement for window.confirm:
 *
 *   if (!(await confirmAction({ title: "Remove this page?", confirmLabel: "Remove", tone: "danger" }))) return;
 *
 * Falls back to the browser's own prompt when no <ConfirmHost /> is mounted, so an action
 * that needs confirmation can never run without one.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  const { hosts, request } = useConfirmStore.getState();
  if (hosts === 0) return Promise.resolve(window.confirm([options.title, options.description].filter(Boolean).join("\n\n")));
  request?.resolve(false);
  return new Promise((resolve) => useConfirmStore.setState({ request: { ...options, resolve } }));
}
