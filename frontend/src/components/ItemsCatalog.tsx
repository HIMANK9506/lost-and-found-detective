import { useState } from "react";
import { Search, Sparkles, Trash2 } from "lucide-react";
import type { ItemPublic, ReportType } from "../types/api";

interface ItemsCatalogProps {
  items: ItemPublic[];
  loading: boolean;
  onRerunMatch: (itemId: string) => void;
  onDeleteItem: (itemId: string) => void;
}

export function ItemsCatalog({
  items,
  loading,
  onRerunMatch,
  onDeleteItem,
}: ItemsCatalogProps) {
  const [filterType, setFilterType] = useState<"all" | ReportType>("all");
  const [query, setQuery] = useState("");

  const filtered = items.filter((item) => {
    if (filterType !== "all" && item.report_type !== filterType) {
      return false;
    }
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.location_text.toLowerCase().includes(q) ||
      item.extracted_attributes.category.toLowerCase().includes(q)
    );
  });

  return (
    <section className="card" aria-labelledby="items-heading">
      <h2 id="items-heading">Reported Lost &amp; Found Items</h2>

      <div className="form-grid" style={{ marginBottom: "1rem" }}>
        <div className="field">
          <label htmlFor="catalog-search">
            <Search size={15} aria-hidden="true" /> Search Items
          </label>
          <input
            id="catalog-search"
            className="input"
            type="search"
            placeholder="Filter by title, brand, location, or category..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="catalog-type-filter">Filter by Type</label>
          <select
            id="catalog-type-filter"
            className="select"
            value={filterType}
            onChange={(e) =>
              setFilterType(e.target.value as "all" | ReportType)
            }
          >
            <option value="all">All Reports</option>
            <option value="lost">Lost Only</option>
            <option value="found">Found Only</option>
          </select>
        </div>
      </div>

      {loading ? (
        <p className="field-hint">Loading reported items...</p>
      ) : filtered.length === 0 ? (
        <p className="field-hint">No items match the current filter.</p>
      ) : (
        <ul className="item-list">
          {filtered.map((item) => (
            <li key={item.id} className="subcard">
              <div className="subcard-header">
                <div style={{ display: "flex", gap: "0.9rem", alignItems: "center" }}>
                  {item.image_url ? (
                    <img
                      src={item.image_url}
                      alt={item.title}
                      className="item-thumb"
                    />
                  ) : (
                    item.report_type === "found" &&
                    item.status !== "confirmed" &&
                    item.status !== "recovered" && (
                      <span className="tag">
                        Photo private until ownership verified
                      </span>
                    )
                  )}
                  <div>
                    <strong>{item.title}</strong>
                    <div className="field-hint">
                      {item.location_text} •{" "}
                      {new Date(item.event_timestamp).toLocaleString()}
                    </div>
                  </div>
                </div>
                <div className="status-pills">
                  <span
                    className={
                      item.report_type === "found"
                        ? "pill pill-success"
                        : "pill pill-warning"
                    }
                  >
                    {item.report_type.toUpperCase()}
                  </span>
                  <span className="pill">{item.status}</span>
                </div>
              </div>

              <p>{item.extracted_attributes.normalized_summary || item.description}</p>

              <div className="tag-row" aria-label="Extracted item attributes">
                <span className="tag">
                  Category: {item.extracted_attributes.category}
                </span>
                {item.extracted_attributes.brand && (
                  <span className="tag">
                    Brand: {item.extracted_attributes.brand}
                  </span>
                )}
                {item.extracted_attributes.color_palette.map((color) => (
                  <span key={`${item.id}-${color}`} className="tag">
                    {color}
                  </span>
                ))}
              </div>

              <div className="action-row" style={{ marginTop: "0.75rem" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onRerunMatch(item.id)}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  Run AI Match Scan
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => onDeleteItem(item.id)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  Delete Report
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
