import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import {
  SearchCheck,
  PlusCircle,
  GitCompare,
  PackageSearch,
  ShieldCheck,
} from "lucide-react";
import {
  getHealth,
  listItems,
  listMatches,
  listNotifications,
  rerunMatch,
  subscribeEvents,
} from "./api/client";
import { IntakeForm } from "./components/IntakeForm";
import { ItemsCatalog } from "./components/ItemsCatalog";
import { MatchesBoard } from "./components/MatchesBoard";
import { NotificationsFeed } from "./components/NotificationsFeed";
import { RecoveryPanel } from "./components/RecoveryPanel";
import { VerificationModal } from "./components/VerificationModal";
import type {
  AgentStep,
  CreateItemResponse,
  HealthResponse,
  ItemPublic,
  MatchCandidate,
  NotificationEvent,
  RecoveryRecord,
  VerificationResult,
} from "./types/api";

type WorkspaceTab = "report" | "matches" | "catalog" | "recovery";

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "report", label: "Report Item" },
  { id: "matches", label: "Matches" },
  { id: "catalog", label: "All Items" },
  { id: "recovery", label: "Recovery" },
];

export function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("report");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [items, setItems] = useState<ItemPublic[]>([]);
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [notifications, setNotifications] = useState<NotificationEvent[]>([]);
  const [agentTrace, setAgentTrace] = useState<AgentStep[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [verifyingMatch, setVerifyingMatch] = useState<MatchCandidate | null>(
    null
  );
  const [confirmedVerifications, setConfirmedVerifications] = useState<
    Array<{ match: MatchCandidate; result: VerificationResult }>
  >([]);
  const [recoveries, setRecoveries] = useState<RecoveryRecord[]>([]);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [itemsRes, matchesRes, notesRes] = await Promise.all([
        listItems(),
        listMatches(),
        listNotifications(),
      ]);
      setItems(itemsRes.items);
      setMatches(matchesRes.matches);
      setNotifications(notesRes.notifications);
    } catch {
      // Backend may still be booting during local/dev setup
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    void getHealth()
      .then(setHealth)
      .catch(() => setHealth(null));
    void loadWorkspaceData();

    const unsubscribe = subscribeEvents(
      (event) => {
        setNotifications((prev) =>
          prev.some((n) => n.id === event.id) ? prev : [event, ...prev].slice(0, 25)
        );
        if (event.type === "match_found" || event.type === "item_recovered") {
          void loadWorkspaceData();
        }
      },
      (connected) => setSseConnected(connected)
    );
    return unsubscribe;
  }, [loadWorkspaceData]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const nextIndex =
      event.key === "ArrowRight"
        ? (idx + 1) % TABS.length
        : (idx - 1 + TABS.length) % TABS.length;
    setActiveTab(TABS[nextIndex].id);
  }

  function handleItemCreated(response: CreateItemResponse) {
    setItems((prev) => [response.item, ...prev]);
    if (response.matches.length > 0) {
      setMatches((prev) => {
        const ids = new Set(response.matches.map((m) => m.id));
        return [...response.matches, ...prev.filter((m) => !ids.has(m.id))];
      });
      setStatusBanner(
        `Report saved and ${response.matches.length} potential match(es) found.`
      );
      setActiveTab("matches");
    } else {
      setStatusBanner(
        "Report saved and analyzed by Gemini. We will alert you when a match appears."
      );
    }
    setAgentTrace(response.agent_trace);
  }

  async function handleRerunMatch(itemId: string) {
    try {
      const res = await rerunMatch(itemId);
      setMatches((prev) => {
        const ids = new Set(res.matches.map((m) => m.id));
        return [...res.matches, ...prev.filter((m) => !ids.has(m.id))];
      });
      setStatusBanner(
        `AI match scan complete: ${res.matches.length} candidate(s) evaluated.`
      );
      setActiveTab("matches");
    } catch {
      setStatusBanner("Could not run match scan right now.");
    }
  }

  function handleVerified(result: VerificationResult, match: MatchCandidate) {
    if (result.status === "confirmed") {
      setConfirmedVerifications((prev) => [
        { match, result },
        ...prev.filter(
          (entry) => entry.result.verification_id !== result.verification_id
        ),
      ]);
      setStatusBanner(
        `Ownership confirmed (${result.score}/100)! Proceed to Recovery to schedule pickup.`
      );
    } else {
      setStatusBanner(
        `Verification status: ${result.status} (${result.score}/100).`
      );
    }
    void loadWorkspaceData();
  }

  function renderTabIcon(id: WorkspaceTab) {
    switch (id) {
      case "report":
        return <PlusCircle size={16} aria-hidden="true" />;
      case "matches":
        return <GitCompare size={16} aria-hidden="true" />;
      case "catalog":
        return <PackageSearch size={16} aria-hidden="true" />;
      case "recovery":
        return <ShieldCheck size={16} aria-hidden="true" />;
    }
  }

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <header className="app-header">
        <div>
          <h1 className="brand-title">
            <SearchCheck size={28} aria-hidden="true" />
            The Lost &amp; Found Detective
          </h1>
          <p className="brand-subtitle">
            Multimodal AI matching, non-leading ownership verification, and safe recovery workflow.
          </p>
        </div>

        <div className="status-pills" aria-label="System status">
          <span
            className={
              health?.gemini_configured ? "pill pill-success" : "pill pill-warning"
            }
          >
            {health?.gemini_configured ? "Gemini Connected" : "Gemini Key Pending"}
          </span>
          <span className="pill">
            Store: {health?.db_backend ?? "connecting"}
          </span>
          <span className="pill">Matches: {matches.length}</span>
        </div>
      </header>

      <nav aria-label="Workspace views" className="tab-nav" role="tablist">
        {TABS.map((tab, idx) => (
          <button
            key={tab.id}
            id={`tab-${tab.id}`}
            type="button"
            role="tab"
            className="tab-button"
            aria-selected={activeTab === tab.id}
            aria-controls={`panel-${tab.id}`}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(e) => handleTabKeyDown(e, idx)}
          >
            {renderTabIcon(tab.id)}
            {tab.label}
            {tab.id === "matches" && matches.length > 0
              ? ` (${matches.length})`
              : ""}
          </button>
        ))}
      </nav>

      {statusBanner && (
        <div className="alert alert-success" role="status" aria-live="polite">
          {statusBanner}
        </div>
      )}

      <div className="layout-grid">
        <main id="main-content" tabIndex={-1}>
          {activeTab === "report" && (
            <div
              id="panel-report"
              role="tabpanel"
              aria-labelledby="tab-report"
            >
              <IntakeForm onItemCreated={handleItemCreated} />
            </div>
          )}

          {activeTab === "matches" && (
            <div
              id="panel-matches"
              role="tabpanel"
              aria-labelledby="tab-matches"
            >
              <MatchesBoard
                matches={matches}
                loading={loadingData}
                onRefreshMatches={() => void loadWorkspaceData()}
                onStartVerification={(match) => setVerifyingMatch(match)}
              />
            </div>
          )}

          {activeTab === "catalog" && (
            <div
              id="panel-catalog"
              role="tabpanel"
              aria-labelledby="tab-catalog"
            >
              <ItemsCatalog
                items={items}
                loading={loadingData}
                onRerunMatch={(itemId) => void handleRerunMatch(itemId)}
              />
            </div>
          )}

          {activeTab === "recovery" && (
            <div
              id="panel-recovery"
              role="tabpanel"
              aria-labelledby="tab-recovery"
            >
              <RecoveryPanel
                confirmedVerifications={confirmedVerifications}
                recoveries={recoveries}
                onRecoveryScheduled={(rec) => {
                  setRecoveries((prev) => [rec, ...prev]);
                  setStatusBanner(
                    `Safe pickup scheduled at ${rec.pickup_location}.`
                  );
                }}
                onRecoveryCompleted={(updated) => {
                  setRecoveries((prev) =>
                    prev.map((r) => (r.id === updated.id ? updated : r))
                  );
                  setStatusBanner("Item marked as recovered!");
                  void loadWorkspaceData();
                }}
              />
            </div>
          )}
        </main>

        <NotificationsFeed
          notifications={notifications}
          agentTrace={agentTrace}
          sseConnected={sseConnected}
        />
      </div>

      {verifyingMatch && (
        <VerificationModal
          match={verifyingMatch}
          onClose={() => setVerifyingMatch(null)}
          onVerified={handleVerified}
        />
      )}
    </div>
  );
}

export default App;
