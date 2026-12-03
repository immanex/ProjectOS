import type { ReactNode } from "react";

export interface NavItem {
  label: string;
  symbol: string;
  isActive?: boolean;
  onClick: () => void;
}

export interface ProjectItem {
  id: string;
  name: string;
  color: string;
  isSelected?: boolean;
  onClick: () => void;
}

export interface ProfileData {
  initials: string;
  workspaceName: string;
  subtitle: string;
}

export interface SidebarProps {
  /**
   * Main navigation items (Overview, My tasks, etc.)
   */
  navItems: NavItem[];

  /**
   * Project list items to display
   */
  projects: ProjectItem[];

  /**
   * Profile/workspace information to display at the bottom
   */
  profile?: ProfileData;

  /**
   * Optional: Handler for creating a new project
   */
  onCreateProject?: () => void;

  /**
   * Optional: Custom content for sidebar bottom section
   */
  bottomContent?: ReactNode;

  /**
   * Optional: Whether the mobile menu is open
   */
  mobileOpen?: boolean;

  /**
   * Optional: Handler for toggling mobile menu
   */
  onToggleMobile?: () => void;
}

/**
 * Sidebar component matching the prototype's visual design.
 * No hardcoded data — all content is passed via props.
 */
export function Sidebar({
  navItems,
  projects,
  profile,
  onCreateProject,
  bottomContent,
  mobileOpen = false,
  onToggleMobile,
}: SidebarProps) {
  const sidebarClass = `sidebar ${mobileOpen ? "open" : ""}`;

  return (
    <aside className={sidebarClass}>
      <div className="sidebar-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div className="logo">
          <span className="logomark">◈</span>
          Project<span style={{ color: "#9b8bff", marginLeft: "-10px" }}>OS</span>
        </div>
        {onToggleMobile && (
          <button
            className="btn secondary small mobile-menu"
            onClick={onToggleMobile}
            aria-label="Toggle menu"
            type="button"
          >
            ☰ Menu
          </button>
        )}
      </div>

      <div className="main-nav" style={{ marginBottom: "12px" }}>
        {navItems.map((item, index) => (
          <button
            key={index}
            className={`nav ${item.isActive ? "active" : ""}`}
            onClick={item.onClick}
            type="button"
          >
            <span className="symbol" style={{ width: "20px", textAlign: "center", fontSize: "17px" }}>
              {item.symbol}
            </span>
            {item.label}
          </button>
        ))}
      </div>

      <div
        className="section-label"
        style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
      >
        Your projects
        {onCreateProject && (
          <button
            className="icon-btn"
            onClick={onCreateProject}
            title="New project"
            style={{ fontSize: "19px" }}
            type="button"
          >
            ＋
          </button>
        )}
      </div>

      <div className="project-list" style={{ maxHeight: "40vh", overflowY: "auto" }}>
        {projects.map((project) => (
          <button
            key={project.id}
            className={`project-link ${project.isSelected ? "selected" : ""}`}
            onClick={project.onClick}
            type="button"
          >
            <span className="dot" style={{ width: "9px", height: "9px", borderRadius: "4px", flexShrink: 0, background: project.color }} />
            <span className="project-title" style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1 }}>
              {project.name}
            </span>
          </button>
        ))}
        {onCreateProject && (
          <button className="project-link" onClick={onCreateProject} type="button">
            <span className="plus" style={{ marginLeft: "auto", color: "#a6b0c6" }}>＋</span> New project
          </button>
        )}
      </div>

      {(profile || bottomContent) && (
        <div className="sidebar-bottom">
          {profile && (
            <>
              <div className="profile">
                <div className="avatar">{profile.initials}</div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: "13px", color: "#dbe3f5" }}>
                    {profile.workspaceName}
                  </div>
                  <div style={{ fontSize: "11px", color: "#8797b0" }}>
                    {profile.subtitle}
                  </div>
                </div>
              </div>
              <p style={{ lineHeight: 1.6, marginTop: "12px", margin: 0 }}>
                MVP preview · Data saves in this browser
              </p>
            </>
          )}
          {bottomContent}
        </div>
      )}
    </aside>
  );
}
