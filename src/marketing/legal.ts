import type { ReactNode } from "react";

/** Facts both legal pages state. Change the date whenever either page's text changes. */
export const legal = {
  updated: "6 December 2026",
  updatedIso: "2026-12-06",
  contactEmail: "imaxcryps@gmail.com",
} as const;

/** One numbered part of a legal page, listed in its contents. */
export type LegalSection = { id: string; title: string; body: ReactNode };
