import { useState } from "react";
import { Menu, Moon, Plus, SearchCheck, Sun, X } from "lucide-react";

export type WorkspaceTab = "report" | "matches" | "catalog" | "recovery";

interface HeaderProps {
  activeTab: WorkspaceTab;
  matchCount: number;
  darkMode: boolean;
  onSelectTab: (tab: WorkspaceTab) => void;
  onToggleTheme: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "catalog", label: "Discover" },
  { id: "matches", label: "Matches" },
  { id: "recovery", label: "Recovery" },
  { id: "report", label: "Submit" },
];

export function Header({
  activeTab,
  matchCount,
  darkMode,
  onSelectTab,
  onToggleTheme,
}: HeaderProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  function handleNavigate(tab: WorkspaceTab) {
    onSelectTab(tab);
    setDrawerOpen(false);
  }

  return (
    <header className="site-header">
      <div className="container header-inner">
        <div className="header-left">
          <button
            type="button"
            className="brand-link"
            onClick={() => handleNavigate("report")}
          >
            <span className="brand-mark" aria-hidden="true">
              <SearchCheck size={17} />
            </span>
            <span>Lost &amp; Found Detective</span>
          </button>

          <nav className="header-nav" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="nav-link"
                aria-current={activeTab === item.id ? "page" : undefined}
                onClick={() => handleNavigate(item.id)}
              >
                {item.label}
                {item.id === "matches" && matchCount > 0
                  ? ` (${matchCount})`
                  : ""}
              </button>
            ))}
          </nav>
        </div>

        <div className="header-right">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => handleNavigate("report")}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Report Item</span>
          </button>

          <button
            type="button"
            className="btn btn-icon"
            onClick={onToggleTheme}
            aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            title={darkMode ? "Light mode" : "Dark mode"}
          >
            {darkMode ? (
              <Sun size={16} aria-hidden="true" />
            ) : (
              <Moon size={16} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="btn btn-icon mobile-menu-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
          >
            <Menu size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {drawerOpen && (
        <div
          className="mobile-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div className="mobile-drawer">
            <div className="subcard-header">
              <strong>Navigation</strong>
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="btn btn-secondary"
                onClick={() => handleNavigate(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
