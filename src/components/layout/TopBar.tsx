import type { ReactNode } from "react";

export interface Breadcrumb {
  /**
   * Workspace name or parent context
   */
  workspace: string;

  /**
   * Current page name
   */
  page: string;
}

export interface TopBarProps {
  /**
   * Breadcrumb navigation information
   */
  breadcrumb: Breadcrumb;

  /**
   * Optional: Content to display on the right side (pills, actions, etc.)
   */
  rightContent?: ReactNode;
}

/**
 * Top bar component matching the prototype's design.
 * Displays breadcrumb navigation and optional right-side content.
 */
export function TopBar({ breadcrumb, rightContent }: TopBarProps) {
  return (
    <header className="top-bar">
      <div className="crumb">
        {breadcrumb.workspace} <span style={{ padding: "0 8px", color: "#44516a" }}>/</span>
        <strong>{breadcrumb.page}</strong>
      </div>
      {rightContent && <div className="top-right">{rightContent}</div>}
    </header>
  );
}
