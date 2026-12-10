import { useEffect, useState, type FormEvent } from "react";
import { X, ShieldCheck, KeyRound } from "lucide-react";
import {
  ApiClientError,
  deliverHandoffCode,
  startVerification,
  submitVerification,
} from "../api/client";
import type {
  MatchCandidate,
  VerificationResult,
  VerificationSessionPublic,
} from "../types/api";

interface VerificationModalProps {
  match: MatchCandidate;
  onClose: () => void;
  onVerified: (
    result: VerificationResult,
    match: MatchCandidate,
    retrievedCode?: string
  ) => void;
}

export function VerificationModal({
  match,
  onClose,
  onVerified,
}: VerificationModalProps) {
  const [claimantName, setClaimantName] = useState(match.lost_item.reporter_name);
  const [claimantContact, setClaimantContact] = useState("");
  const [session, setSession] = useState<VerificationSessionPublic | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [deliveredCode, setDeliveredCode] = useState<string | null>(null);
  const [deliveryWarning, setDeliveryWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    if (!claimantName.trim() || !claimantContact.trim()) {
      setErrorMessage("Please enter your name and contact email/handle.");
      return;
    }

    setBusy(true);
    try {
      const started = await startVerification({
        match_id: match.id,
        claimant_name: claimantName.trim(),
        claimant_contact: claimantContact.trim(),
      });
      setSession(started);
      const initial: Record<string, string> = {};
      started.questions.forEach((q) => {
        initial[q.id] = "";
      });
      setAnswers(initial);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : "Could not start ownership verification."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitAnswers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) return;
    setErrorMessage(null);

    const payload = session.questions.map((q) => ({
      question_id: q.id,
      answer: (answers[q.id] ?? "").trim(),
    }));
    if (payload.some((p) => p.answer.length === 0)) {
      setErrorMessage("Please answer every verification question.");
      return;
    }

    setBusy(true);
    try {
      const evaluated = await submitVerification(session.verification_id, payload);
      setResult(evaluated);
      onVerified(evaluated, match);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : "Failed to evaluate verification answers."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDeliverCode() {
    if (!result) return;
    setErrorMessage(null);
    setBusy(true);
    try {
      const receipt = await deliverHandoffCode(
        result.verification_id,
        claimantContact
      );
      setDeliveredCode(receipt.handoff_code);
      setDeliveryWarning(receipt.warning);
      onVerified(result, match, receipt.handoff_code);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : "Could not retrieve private handoff code."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="verify-modal-title"
    >
      <div className="modal-panel">
        <div className="subcard-header">
          <h2 id="verify-modal-title">
            <ShieldCheck size={20} aria-hidden="true" /> Ownership Verification
          </h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onClose}
            aria-label="Close ownership verification dialog"
          >
            <X size={16} aria-hidden="true" /> Close
          </button>
        </div>

        <p className="field-hint">
          Matching <strong>{match.lost_item.title}</strong> with{" "}
          <strong>{match.found_item.title}</strong>. Questions are generated from private item details so only the true owner can pass.
        </p>

        {errorMessage && (
          <div className="alert alert-error" role="alert">
            {errorMessage}
          </div>
        )}

        {!session && (
          <form onSubmit={handleStart} className="form-grid" noValidate>
            <div className="field">
              <label htmlFor="claimant-name">Claimant Name</label>
              <input
                id="claimant-name"
                className="input"
                type="text"
                required
                value={claimantName}
                onChange={(e) => setClaimantName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="claimant-contact">Claimant Contact</label>
              <input
                id="claimant-contact"
                className="input"
                type="text"
                required
                placeholder="you@example.com"
                value={claimantContact}
                onChange={(e) => setClaimantContact(e.target.value)}
              />
            </div>
            <div className="field-full">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy
                  ? "Generating Non-Leading Questions..."
                  : "Generate Verification Questions"}
              </button>
            </div>
          </form>
        )}

        {session && !result && (
          <form onSubmit={handleSubmitAnswers} className="form-grid" noValidate>
            {session.questions.map((question, idx) => (
              <div key={question.id} className="field field-full">
                <label htmlFor={`verify-q-${question.id}`}>
                  Question {idx + 1}: {question.prompt}
                </label>
                {question.hint && (
                  <span className="field-hint">Hint: {question.hint}</span>
                )}
                <input
                  id={`verify-q-${question.id}`}
                  className="input"
                  type="text"
                  required
                  value={answers[question.id] ?? ""}
                  onChange={(e) =>
                    setAnswers((prev) => ({
                      ...prev,
                      [question.id]: e.target.value,
                    }))
                  }
                />
              </div>
            ))}
            <div className="field-full">
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Evaluating Answers with Gemini..." : "Submit Answers"}
              </button>
            </div>
          </form>
        )}

        {result && (
          <div>
            <div
              className={
                result.status === "confirmed"
                  ? "alert alert-success"
                  : result.status === "needs_review"
                  ? "alert alert-warning"
                  : "alert alert-error"
              }
              role="status"
            >
              <p>
                <strong>Result:</strong> {result.status.toUpperCase()} (Score:{" "}
                {result.score}/100)
              </p>
              <p>{result.reasoning}</p>
            </div>

            {result.status === "confirmed" && !deliveredCode && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={handleDeliverCode}
              >
                <KeyRound size={16} aria-hidden="true" />
                {busy
                  ? "Retrieving Single-Use Code..."
                  : "Retrieve Private Handoff Code"}
              </button>
            )}

            {deliveredCode && (
              <div className="alert alert-success" role="status">
                <p>
                  <strong>Private Handoff Code:</strong>{" "}
                  <code>{deliveredCode}</code>
                </p>
                {deliveryWarning && (
                  <p className="field-hint">{deliveryWarning}</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
