import { useState } from "react";
import { ArrowRight, Check, Copy, Sparkles } from "lucide-react";
import type { HealthResponse } from "../../types/api";
import type { WorkspaceTab } from "./Header";

interface HeroSectionProps {
  health: HealthResponse | null;
  itemCount: number;
  matchCount: number;
  selectedCategory: string;
  categories: string[];
  onSelectCategory: (category: string) => void;
  onNavigateTab: (tab: WorkspaceTab) => void;
}

export function HeroSection({
  health,
  itemCount,
  matchCount,
  selectedCategory,
  categories,
  onSelectCategory,
  onNavigateTab,
}: HeroSectionProps) {
  const [copiedCli, setCopiedCli] = useState(false);

  async function handleCopyCli() {
    const cmd = `curl -s ${window.location.origin}/health`;
    try {
      await navigator.clipboard?.writeText(cmd);
      setCopiedCli(true);
      setTimeout(() => setCopiedCli(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  }

  return (
    <section className="hero-section" aria-labelledby="hero-heading">
      <div className="container hero-grid">
        <div>
          <div className="hero-badge">
            <Sparkles size={14} aria-hidden="true" />
            <span>
              {health?.gemini_configured ? "Gemini Connected" : "Gemini Key Pending"} •{" "}
              Store: {health?.db_backend ?? "connecting"} • {itemCount} reports •{" "}
              {matchCount} matches
            </span>
          </div>

          <h1 id="hero-heading" className="hero-title">
            The Lost &amp; Found Detective
          </h1>
          <p className="hero-subtitle">
            Multimodal AI matching, non-leading ownership verification, and safe
            recovery workflow. Upload a photo and description — private clues stay
            hidden until true ownership is confirmed.
          </p>

          <div className="hero-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigateTab("catalog")}
            >
              <span>Browse Items</span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => onNavigateTab("report")}
            >
              Submit Lost / Found Report
            </button>
          </div>
        </div>

        <div className="hero-panel">
          <p className="hero-panel-label">Quick Category Filter</p>
          <div className="hero-categories" role="group" aria-label="Filter by category">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                className="chip-btn"
                aria-pressed={selectedCategory === cat}
                onClick={() => {
                  onSelectCategory(cat);
                  onNavigateTab("catalog");
                }}
              >
                {cat === "all" ? "All Categories" : cat}
              </button>
            ))}
          </div>

          <p className="hero-panel-label">Agent Stack &amp; Health Endpoint</p>
          <div className="cli-pill">
            <code>GET /health → {health?.db_backend ?? "sqlite"}</code>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => void handleCopyCli()}
              aria-label="Copy health check curl command"
            >
              {copiedCli ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <Copy size={13} aria-hidden="true" />
              )}
              <span>{copiedCli ? "Copied" : "Copy"}</span>
            </button>
          </div>

          <div className="integrations-row" aria-label="Powered by">
            <span className="integration-badge">Gemini 3.1 Flash</span>
            <span className="integration-badge">Cloud Firestore</span>
            <span className="integration-badge">FastAPI</span>
            <span className="integration-badge">WCAG 2.2 AA</span>
          </div>
        </div>
      </div>
    </section>
  );
}
