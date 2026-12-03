/**
 * Example usage of the AppShell, Sidebar, and TopBar components.
 * This demonstrates the visual system without hardcoded data.
 * 
 * To use in your app:
 * 1. Pass your actual navigation items to Sidebar
 * 2. Pass your breadcrumb data to TopBar
 * 3. Render your page content as children
 */

import { AppShell } from "./AppShell";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export function AppShellExample() {
  // Example: navigation items would come from your router/state
  const navItems = [
    { label: "Overview", symbol: "◫", isActive: true, onClick: () => console.log("Navigate to overview") },
    { label: "My tasks", symbol: "☑", isActive: false, onClick: () => console.log("Navigate to tasks") },
    { label: "Project assistant", symbol: "✦", isActive: false, onClick: () => console.log("Navigate to assistant") },
  ];

  // Example: projects would come from your API/database
  const projects = [
    { id: "p1", name: "TMN Website Redesign", color: "#8170ff", isSelected: true, onClick: () => console.log("Open project p1") },
    { id: "p2", name: "Kintoria Brand Identity", color: "#e9a774", isSelected: false, onClick: () => console.log("Open project p2") },
    { id: "p3", name: "Mobile App Launch", color: "#43c9ad", isSelected: false, onClick: () => console.log("Open project p3") },
  ];

  // Example: profile data would come from authentication
  const profile = {
    initials: "YO",
    workspaceName: "Your Workspace",
    subtitle: "Local demo account",
  };

  return (
    <AppShell
      sidebar={
        <Sidebar
          navItems={navItems}
          projects={projects}
          profile={profile}
          onCreateProject={() => console.log("Create new project")}
        />
      }
      topBar={
        <TopBar
          breadcrumb={{ workspace: "Workspace", page: "Overview" }}
          rightContent={
            <>
              <span className="pill">✦ Interactive prototype</span>
              <span>◉ Offline-first demo</span>
            </>
          }
        />
      }
    >
      {/* Your page content goes here */}
      <section className="hero">
        <div>
          <div className="eyebrow">TEAM WORKSPACE</div>
          <h1>Good to see you 👋</h1>
          <p className="sub">All your projects, conversations and decisions — organized in one place.</p>
        </div>
        <button className="btn" type="button">＋ New project</button>
      </section>

      <div className="stats">
        <div className="stat">
          <div className="stat-label">
            Active projects
            <span className="stat-icon">◫</span>
          </div>
          <div className="stat-value">3</div>
          <div className="stat-desc">Projects in your workspace</div>
        </div>
        <div className="stat">
          <div className="stat-label">
            Open tasks
            <span className="stat-icon">☑</span>
          </div>
          <div className="stat-value">5</div>
          <div className="stat-desc">Remaining across projects</div>
        </div>
        <div className="stat">
          <div className="stat-label">
            Completed tasks
            <span className="stat-icon">✓</span>
          </div>
          <div className="stat-value">2</div>
          <div className="stat-desc">Tasks marked done</div>
        </div>
        <div className="stat">
          <div className="stat-label">
            Saved decisions
            <span className="stat-icon">◈</span>
          </div>
          <div className="stat-value">1</div>
          <div className="stat-desc">Searchable team decisions</div>
        </div>
      </div>

      <div className="layout">
        <section className="panel">
          <div className="panel-header">
            <h3>Your projects</h3>
            <button className="linkbtn" type="button">＋ Add project</button>
          </div>
          <div className="panel-body">
            <div className="empty">
              Connect your data source to see projects here.
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-header">
            <h3>Recent activity</h3>
          </div>
          <div className="panel-body">
            <div className="empty">
              Your activity will appear here.
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
