import { useId, useState, type ChangeEvent, type FormEvent } from "react";
import { Upload, Sparkles } from "lucide-react";
import { createItem, ApiClientError } from "../api/client";
import type { CreateItemResponse, ReportType } from "../types/api";

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

interface IntakeFormProps {
  onItemCreated: (response: CreateItemResponse) => void;
}

function toLocalDateTimeInputValue(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

export function IntakeForm({ onItemCreated }: IntakeFormProps) {
  const formId = useId();
  const [reportType, setReportType] = useState<ReportType>("lost");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [locationText, setLocationText] = useState("");
  const [eventTimestamp, setEventTimestamp] = useState(() =>
    toLocalDateTimeInputValue(new Date())
  );
  const [reporterName, setReporterName] = useState("");
  const [reporterContact, setReporterContact] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setErrorMessage(null);
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setImageFile(null);
      setPreviewUrl(null);
      return;
    }
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setErrorMessage("Please upload a JPEG, PNG, or WebP image.");
      event.target.value = "";
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setErrorMessage("Image must be 4 MB or smaller.");
      event.target.value = "";
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPreviewUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);

    if (title.trim().length < 3) {
      setErrorMessage("Item title must be at least 3 characters.");
      return;
    }
    if (description.trim().length < 10) {
      setErrorMessage(
        "Description must be at least 10 characters so the AI can match attributes."
      );
      return;
    }
    if (locationText.trim().length < 2) {
      setErrorMessage("Please enter where the item was lost or found.");
      return;
    }
    if (!reporterName.trim() || !reporterContact.trim()) {
      setErrorMessage(
        "Please enter your name and contact email/handle for match alerts."
      );
      return;
    }

    setSubmitting(true);
    try {
      const isoTime = new Date(eventTimestamp).toISOString();
      const result = await createItem({
        report_type: reportType,
        title,
        description,
        location_text: locationText,
        event_timestamp: isoTime,
        reporter_name: reporterName,
        reporter_contact: reporterContact,
        image: imageFile,
      });
      onItemCreated(result);
      setTitle("");
      setDescription("");
      setLocationText("");
      setImageFile(null);
      setPreviewUrl(null);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Could not submit item report. Check server connection.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="card" aria-labelledby={`${formId}-heading`}>
      <h2 id={`${formId}-heading`}>Report a Lost or Found Item</h2>
      <p className="field-hint">
        Gemini multimodal extracts visual &amp; text clues, keeps private details out of public listings, and runs autonomous matching immediately.
      </p>

      {errorMessage && (
        <div className="alert alert-error" role="alert">
          {errorMessage}
        </div>
      )}

      <form onSubmit={handleSubmit} className="form-grid" noValidate>
        <fieldset className="radio-group field-full">
          <legend className="field-hint">Report Type</legend>
          <label className="radio-card">
            <input
              type="radio"
              name="report_type"
              value="lost"
              checked={reportType === "lost"}
              onChange={() => setReportType("lost")}
            />
            <span>I Lost an Item</span>
          </label>
          <label className="radio-card">
            <input
              type="radio"
              name="report_type"
              value="found"
              checked={reportType === "found"}
              onChange={() => setReportType("found")}
            />
            <span>I Found an Item</span>
          </label>
        </fieldset>

        <div className="field field-full">
          <label htmlFor={`${formId}-title`}>Item Title</label>
          <input
            id={`${formId}-title`}
            className="input"
            type="text"
            required
            maxLength={120}
            placeholder="e.g., Matte black Sony WH-1000XM5 headphones"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="field field-full">
          <label htmlFor={`${formId}-description`}>Detailed Description</label>
          <textarea
            id={`${formId}-description`}
            className="textarea"
            required
            maxLength={2000}
            aria-describedby={`${formId}-desc-hint`}
            placeholder="Describe color, brand, case, stickers, scratches, or contents."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <span id={`${formId}-desc-hint`} className="field-hint">
            Mention distinguishing details. For found items, private facts and photos stay redacted until ownership is verified.
          </span>
        </div>

        <div className="field">
          <label htmlFor={`${formId}-location`}>Location</label>
          <input
            id={`${formId}-location`}
            className="input"
            type="text"
            required
            maxLength={200}
            placeholder="e.g., NIAT KKH Main Cafeteria, 2nd Floor"
            value={locationText}
            onChange={(e) => setLocationText(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${formId}-timestamp`}>Date &amp; Time Lost/Found</label>
          <input
            id={`${formId}-timestamp`}
            className="input"
            type="datetime-local"
            required
            value={eventTimestamp}
            onChange={(e) => setEventTimestamp(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${formId}-name`}>Your Name</label>
          <input
            id={`${formId}-name`}
            className="input"
            type="text"
            required
            maxLength={80}
            placeholder="e.g., Aarav"
            value={reporterName}
            onChange={(e) => setReporterName(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${formId}-contact`}>Contact Email or Handle</label>
          <input
            id={`${formId}-contact`}
            className="input"
            type="text"
            required
            maxLength={120}
            placeholder="e.g., aarav@example.com"
            value={reporterContact}
            onChange={(e) => setReporterContact(e.target.value)}
          />
        </div>

        <div className="field field-full">
          <label htmlFor={`${formId}-image`}>
            <Upload size={16} aria-hidden="true" /> Item Photo (JPEG, PNG, or WebP, max 4 MB)
          </label>
          <input
            id={`${formId}-image`}
            className="input"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-describedby={`${formId}-privacy-hint`}
            onChange={handleFileChange}
          />
          <span id={`${formId}-privacy-hint`} className="field-hint">
            Privacy notice: EXIF metadata is stripped and images are resized for Gemini matching. Found photos stay hidden until verified, and reports can be deleted in All Items.
          </span>
          {previewUrl && (
            <img
              src={previewUrl}
              alt="Preview of uploaded item"
              className="preview-img"
            />
          )}
        </div>

        <div className="field-full">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
          >
            <Sparkles size={18} aria-hidden="true" />
            {submitting
              ? "Analyzing with Gemini & Searching Matches..."
              : "Submit & Run Detective Agent"}
          </button>
        </div>
      </form>
    </section>
  );
}
