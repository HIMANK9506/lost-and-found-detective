import type { WorkspaceTab } from "./Header";

interface FooterProps {
  onSelectTab: (tab: WorkspaceTab) => void;
}

export function Footer({ onSelectTab }: FooterProps) {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div>
          <strong>The Lost &amp; Found Detective</strong> — AI-powered multimodal
          intake, non-leading verification, and safe recovery.
        </div>
        <div className="action-row">
          <button
            type="button"
            className="nav-link"
            onClick={() => onSelectTab("report")}
          >
            Report
          </button>
          <button
            type="button"
            className="nav-link"
            onClick={() => onSelectTab("matches")}
          >
            Matches
          </button>
          <button
            type="button"
            className="nav-link"
            onClick={() => onSelectTab("catalog")}
          >
            Directory
          </button>
          <button
            type="button"
            className="nav-link"
            onClick={() => onSelectTab("recovery")}
          >
            Recovery
          </button>
        </div>
      </div>
    </footer>
  );
}
