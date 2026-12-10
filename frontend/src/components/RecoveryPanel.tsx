import { useState, type FormEvent } from "react";
import { CheckCircle2, MapPin } from "lucide-react";
import {
  ApiClientError,
  completeRecovery,
  scheduleRecovery,
} from "../api/client";
import type {
  MatchCandidate,
  RecoveryRecord,
  VerificationResult,
} from "../types/api";

interface VerifiedEntry {
  match: MatchCandidate;
  result: VerificationResult;
  retrievedCode?: string;
}

interface RecoveryPanelProps {
  confirmedVerifications: VerifiedEntry[];
  recoveries: RecoveryRecord[];
  onRecoveryScheduled: (record: RecoveryRecord) => void;
  onRecoveryCompleted: (record: RecoveryRecord) => void;
}

export function RecoveryPanel({
  confirmedVerifications,
  recoveries,
  onRecoveryScheduled,
  onRecoveryCompleted,
}: RecoveryPanelProps) {
  const [selectedVerificationId, setSelectedVerificationId] = useState(
    confirmedVerifications[0]?.result.verification_id ?? ""
  );
  const [pickupLocation, setPickupLocation] = useState(
    "NIAT KKH Security Desk, Ground Floor"
  );
  const [pickupTime, setPickupTime] = useState(() =>
    new Date(Date.now() + 3_600_000).toISOString().slice(0, 16)
  );
  const [notes, setNotes] = useState("");
  const [handoffInputs, setHandoffInputs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    const chosen =
      confirmedVerifications.find(
        (v) => v.result.verification_id === selectedVerificationId
      ) ?? confirmedVerifications[0];
    if (!chosen) {
      setErrorMessage("Confirm ownership verification on a match first.");
      return;
    }

    setBusy(true);
    try {
      const record = await scheduleRecovery({
        match_id: chosen.match.id,
        verification_id: chosen.result.verification_id,
        pickup_location: pickupLocation.trim(),
        pickup_time: new Date(pickupTime).toISOString(),
        notes: notes.trim() || undefined,
      });
      onRecoveryScheduled(record);
      if (chosen.retrievedCode) {
        setHandoffInputs((prev) => ({
          ...prev,
          [record.id]: chosen.retrievedCode ?? "",
        }));
      }
      setNotes("");
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : "Could not schedule item handoff."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleComplete(recoveryId: string) {
    setErrorMessage(null);
    const code = (handoffInputs[recoveryId] ?? "").trim();
    if (!code) {
      setErrorMessage("Enter the private handoff code to confirm item recovery.");
      return;
    }
    setBusy(true);
    try {
      const updated = await completeRecovery(recoveryId, code);
      onRecoveryCompleted(updated);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : "Failed to complete recovery."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-labelledby="recovery-heading">
      <h2 id="recovery-heading">Item Recovery &amp; Handoff</h2>
      <p className="field-hint">
        Coordinate safe pickup once ownership is verified, then confirm handoff with the single-use private verification code.
      </p>

      {errorMessage && (
        <div className="alert alert-error" role="alert">
          {errorMessage}
        </div>
      )}

      {confirmedVerifications.length === 0 ? (
        <p className="field-hint">
          No confirmed verifications in this session yet. Verify a match in the Matches tab to unlock pickup scheduling.
        </p>
      ) : (
        <form onSubmit={handleSchedule} className="form-grid" noValidate>
          <div className="field field-full">
            <label htmlFor="recovery-match-select">Verified Match</label>
            <select
              id="recovery-match-select"
              className="select"
              value={selectedVerificationId}
              onChange={(e) => setSelectedVerificationId(e.target.value)}
            >
              {confirmedVerifications.map(({ match, result, retrievedCode }) => (
                <option
                  key={result.verification_id}
                  value={result.verification_id}
                >
                  {match.lost_item.title} ↔ {match.found_item.title} (
                  {retrievedCode ? "Code retrieved" : "Private code issued"})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="pickup-location">
              <MapPin size={15} aria-hidden="true" /> Safe Pickup Location
            </label>
            <input
              id="pickup-location"
              className="input"
              type="text"
              required
              value={pickupLocation}
              onChange={(e) => setPickupLocation(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="pickup-time">Pickup Date &amp; Time</label>
            <input
              id="pickup-time"
              className="input"
              type="datetime-local"
              required
              value={pickupTime}
              onChange={(e) => setPickupTime(e.target.value)}
            />
          </div>

          <div className="field field-full">
            <label htmlFor="pickup-notes">Handoff Notes (Optional)</label>
            <input
              id="pickup-notes"
              className="input"
              type="text"
              placeholder="e.g., Bring student ID and confirm private handoff code."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          <div className="field-full">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Schedule Safe Handoff
            </button>
          </div>
        </form>
      )}

      {recoveries.length > 0 && (
        <div style={{ marginTop: "1.25rem" }}>
          <h3>Active Recoveries</h3>
          <ul className="match-list">
            {recoveries.map((rec) => (
              <li key={rec.id} className="subcard">
                <div className="subcard-header">
                  <strong>{rec.pickup_location}</strong>
                  <span
                    className={
                      rec.status === "recovered"
                        ? "pill pill-success"
                        : "pill pill-warning"
                    }
                  >
                    {rec.status}
                  </span>
                </div>
                <p className="field-hint">
                  Scheduled: {new Date(rec.pickup_time).toLocaleString()} • Code:{" "}
                  <code>{rec.code_hint ?? "LF-************"}</code>
                </p>
                {rec.status !== "recovered" && (
                  <div className="subcard-header">
                    <label
                      htmlFor={`handoff-${rec.id}`}
                      className="sr-only"
                    >
                      Enter handoff code for recovery {rec.id}
                    </label>
                    <input
                      id={`handoff-${rec.id}`}
                      className="input"
                      type="text"
                      placeholder="Enter private handoff code"
                      value={handoffInputs[rec.id] ?? ""}
                      onChange={(e) =>
                        setHandoffInputs((prev) => ({
                          ...prev,
                          [rec.id]: e.target.value,
                        }))
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      onClick={() => handleComplete(rec.id)}
                    >
                      <CheckCircle2 size={16} aria-hidden="true" />
                      Mark Recovered
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
