import { type ReactNode } from "react";

export interface AppShellProps {
  /**
   * Sidebar content
   */
  sidebar: ReactNode;

  /**
   * Top bar content
   */
  topBar: ReactNode;

  /**
   * Main content area
   */
  children: ReactNode;

  /**
   * Optional: Whether the layout is in mobile responsive mode
   */
  mobileMode?: boolean;
}

/**
 * Main application shell layout matching the prototype's structure:
 * - Sidebar (252px) + Main area
 * - Responsive: sidebar collapses at 680px
 * - Uses design tokens for all styling
 * 
 * No hardcoded data — accepts children/slots for all content.
 */
export function AppShell({ sidebar, topBar, children }: AppShellProps) {
  return (
    <div className="app-shell">
      {sidebar}
      <div className="main">
        {topBar}
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
