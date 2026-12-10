import { Bell, Activity } from "lucide-react";
import type { AgentStep, NotificationEvent } from "../types/api";

interface NotificationsFeedProps {
  notifications: NotificationEvent[];
  agentTrace: AgentStep[];
  sseConnected: boolean;
}

export function NotificationsFeed({
  notifications,
  agentTrace,
  sseConnected,
}: NotificationsFeedProps) {
  return (
    <aside className="card" aria-labelledby="feed-heading">
      <div className="subcard-header">
        <h2 id="feed-heading">
          <Bell size={18} aria-hidden="true" /> Live Agent &amp; Alerts
        </h2>
        <span
          className={sseConnected ? "pill pill-success" : "pill"}
          aria-live="polite"
        >
          {sseConnected && <span className="live-dot" aria-hidden="true" />}
          {sseConnected ? "SSE Live" : "Polling/Ready"}
        </span>
      </div>

      {agentTrace.length > 0 && (
        <div style={{ marginBottom: "1rem" }}>
          <h3>
            <Activity size={16} aria-hidden="true" /> Latest Agent Trace
          </h3>
          <ul className="feed-list" aria-live="polite">
            {agentTrace.map((step, idx) => (
              <li key={`${step.agent}-${idx}`} className="subcard">
                <strong>{step.agent}</strong> — {step.action}
                <div className="field-hint">
                  {step.status} • {new Date(step.timestamp).toLocaleTimeString()}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <h3>Notifications</h3>
      <div aria-live="polite" aria-atomic="false">
        {notifications.length === 0 ? (
          <p className="field-hint">
            No notifications yet. Events appear automatically when items are analyzed, matched, verified, or recovered.
          </p>
        ) : (
          <ul className="feed-list">
            {notifications.map((note) => (
              <li key={note.id} className="subcard">
                <strong>{note.title}</strong>
                <p style={{ margin: "0.25rem 0" }}>{note.message}</p>
                <span className="field-hint">
                  {new Date(note.timestamp).toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
