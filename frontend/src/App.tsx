import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  SearchCheck,
  PlusCircle,
  GitCompare,
  PackageSearch,
  ShieldCheck,
} from "lucide-react";
import {
  deleteItem,
  dismissMatch,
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
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [items, setItems] = useState<ItemPublic[]>([]);
  const [matches, setMatches] = useState<MatchCandidate[]>([]);
  const [notifications, setNotifications] = useState<NotificationEvent[]>([]);
  const [agentTrace, setAgentTrace] = useState<AgentStep[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: "success" | "warning";
    text: string;
  } | null>(null);
  const [verifyingMatch, setVerifyingMatch] = useState<MatchCandidate | null>(
    null
  );
  const [confirmedVerifications, setConfirmedVerifications] = useState<
    Array<{
      match: MatchCandidate;
      result: VerificationResult;
      retrievedCode?: string;
    }>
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
      setItems((prev) => (itemsRes.items.length > 0 ? itemsRes.items : prev));
      setMatches((prev) =>
        matchesRes.matches.length > 0 ? matchesRes.matches : prev
      );
      setNotifications((prev) =>
        notesRes.notifications.length > 0 ? notesRes.notifications : prev
      );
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
          prev.some((n) => n.id === event.id)
            ? prev
            : [event, ...prev].slice(0, 25)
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
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (idx + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (idx - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    setActiveTab(TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  }

  function handleItemCreated(response: CreateItemResponse) {
    setItems((prev) => [
      response.item,
      ...prev.filter((item) => item.id !== response.item.id),
    ]);
    if (response.matches.length > 0) {
      setMatches((prev) => {
        const ids = new Set(response.matches.map((m) => m.id));
        return [...response.matches, ...prev.filter((m) => !ids.has(m.id))];
      });
      setStatusBanner({
        tone: "success",
        text: `Report saved and ${response.matches.length} potential match(es) found.`,
      });
      setActiveTab("matches");
    } else {
      setStatusBanner({
        tone: "success",
        text: "Report saved and analyzed by Gemini. We will alert you when a match appears.",
      });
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
      setStatusBanner({
        tone: "success",
        text: `AI match scan complete: ${res.matches.length} candidate(s) evaluated.`,
      });
      setActiveTab("matches");
    } catch {
      setStatusBanner({
        tone: "warning",
        text: "Could not run match scan right now.",
      });
    }
  }

  async function handleDismissMatch(matchId: string) {
    try {
      await dismissMatch(matchId, "Marked not a match by reviewer");
      setMatches((prev) => prev.filter((m) => m.id !== matchId));
      setStatusBanner({
        tone: "success",
        text: "Match candidate dismissed.",
      });
    } catch {
      setStatusBanner({
        tone: "warning",
        text: "Could not dismiss match candidate.",
      });
    }
  }

  async function handleDeleteItem(itemId: string) {
    try {
      await deleteItem(itemId);
      setItems((prev) => prev.filter((item) => item.id !== itemId));
      setMatches((prev) =>
        prev.filter(
          (m) => m.lost_item_id !== itemId && m.found_item_id !== itemId
        )
      );
      setStatusBanner({
        tone: "success",
        text: "Item report and associated image deleted.",
      });
    } catch {
      setStatusBanner({
        tone: "warning",
        text: "Could not delete item report.",
      });
    }
  }

  function handleVerified(
    result: VerificationResult,
    match: MatchCandidate,
    retrievedCode?: string
  ) {
    setMatches((prev) =>
      prev.map((m) =>
        m.id === match.id
          ? {
              ...m,
              status:
                result.status === "confirmed"
                  ? "confirmed"
                  : result.status === "rejected"
                  ? "matched"
                  : "verifying",
            }
          : m
      )
    );
    if (result.status === "confirmed") {
      setConfirmedVerifications((prev) => [
        { match, result, retrievedCode },
        ...prev.filter(
          (entry) => entry.result.verification_id !== result.verification_id
        ),
      ]);
      setStatusBanner({
        tone: "success",
        text: retrievedCode
          ? "Private handoff code retrieved. Proceed to Recovery to schedule pickup."
          : `Ownership confirmed (${result.score}/100)! Retrieve your private handoff code, then schedule Recovery.`,
      });
    } else {
      setStatusBanner({
        tone: "warning",
        text: `Verification status: ${result.status} (${result.score}/100).`,
      });
    }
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
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            id={`tab-${tab.id}`}
            type="button"
            role="tab"
            tabIndex={activeTab === tab.id ? 0 : -1}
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
        <div
          className={
            statusBanner.tone === "warning"
              ? "alert alert-warning"
              : "alert alert-success"
          }
          role="status"
          aria-live="polite"
        >
          {statusBanner.text}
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
                onDismissMatch={(matchId) => void handleDismissMatch(matchId)}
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
                onDeleteItem={(itemId) => void handleDeleteItem(itemId)}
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
                  setStatusBanner({
                    tone: "success",
                    text: `Safe pickup scheduled at ${rec.pickup_location}.`,
                  });
                }}
                onRecoveryCompleted={(updated) => {
                  setRecoveries((prev) =>
                    prev.map((r) => (r.id === updated.id ? updated : r))
                  );
                  setStatusBanner({
                    tone: "success",
                    text: "Item marked as recovered!",
                  });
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
