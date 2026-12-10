import { ShieldCheck, RefreshCw, XCircle } from "lucide-react";
import type { MatchCandidate } from "../types/api";

interface MatchesBoardProps {
  matches: MatchCandidate[];
  loading: boolean;
  onRefreshMatches: () => void;
  onStartVerification: (match: MatchCandidate) => void;
  onDismissMatch: (matchId: string) => void;
}

function confidencePillClass(confidence: number): string {
  if (confidence >= 75) return "pill pill-success";
  if (confidence >= 50) return "pill pill-warning";
  return "pill";
}

export function MatchesBoard({
  matches,
  loading,
  onRefreshMatches,
  onStartVerification,
  onDismissMatch,
}: MatchesBoardProps) {
  return (
    <section className="card" aria-labelledby="matches-heading">
      <div className="subcard-header">
        <div>
          <h2 id="matches-heading">Autonomous Match Candidates</h2>
          <p className="field-hint">
            Ranked by Gemini visual + semantic similarity and spatiotemporal proximity.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onRefreshMatches}
          disabled={loading}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {loading ? "Refreshing..." : "Refresh Matches"}
        </button>
      </div>

      {matches.length === 0 ? (
        <p className="field-hint">
          No match candidates yet. Report both a lost item and a matching found item to trigger autonomous matching.
        </p>
      ) : (
        <ul className="match-list">
          {matches.map((match) => (
            <li key={match.id} className="subcard">
              <div className="subcard-header">
                <strong>
                  Lost: {match.lost_item.title} ↔ Found: {match.found_item.title}
                </strong>
                <span className={confidencePillClass(match.confidence)}>
                  {match.confidence}% Match
                </span>
              </div>

              <div
                className="confidence-bar"
                role="progressbar"
                aria-label={`Match confidence ${match.confidence} percent`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={match.confidence}
              >
                <div
                  className="confidence-fill"
                  style={{ width: `${match.confidence}%` }}
                />
              </div>

              <div className="tag-row" aria-label="Match score breakdown">
                <span className="tag">Visual: {match.visual_score}%</span>
                <span className="tag">
                  Location &amp; Time: {match.spatiotemporal_score}%
                </span>
                <span className="tag">Status: {match.status}</span>
              </div>

              <ul>
                {match.match_reasons.map((reason, idx) => (
                  <li key={`${match.id}-r-${idx}`}>{reason}</li>
                ))}
              </ul>

              <div className="subcard-header">
                <span className="field-hint">
                  Locations: {match.lost_item.location_text} /{" "}
                  {match.found_item.location_text}
                </span>

                {match.status !== "confirmed" &&
                  match.status !== "recovered" &&
                  match.status !== "dismissed" && (
                    <div className="action-row">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => onDismissMatch(match.id)}
                      >
                        <XCircle size={16} aria-hidden="true" />
                        Not a Match
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onStartVerification(match)}
                      >
                        <ShieldCheck size={16} aria-hidden="true" />
                        Verify Ownership
                      </button>
                    </div>
                  )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
