import { useMemo, useState } from "react";
import { Lock, Search, Sparkles, Trash2, X } from "lucide-react";
import type { ItemPublic, ItemStatus, ReportType } from "../types/api";

interface ItemsCatalogProps {
  items: ItemPublic[];
  loading: boolean;
  selectedCategory?: string;
  onCategoryChange?: (category: string) => void;
  onRerunMatch: (itemId: string) => void;
  onDeleteItem: (itemId: string) => void;
}

export function ItemsCatalog({
  items,
  loading,
  selectedCategory: controlledCategory,
  onCategoryChange,
  onRerunMatch,
  onDeleteItem,
}: ItemsCatalogProps) {
  const [filterType, setFilterType] = useState<"all" | ReportType>("all");
  const [filterStatus, setFilterStatus] = useState<"all" | ItemStatus>("all");
  const [localCategory, setLocalCategory] = useState("all");
  const [sortBy, setSortBy] = useState<"newest" | "title">("newest");
  const [query, setQuery] = useState("");

  const activeCategory = controlledCategory ?? localCategory;
  function setCategory(next: string) {
    setLocalCategory(next);
    onCategoryChange?.(next);
  }

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    items.forEach((item) => {
      const cat = item.extracted_attributes.category || "other";
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter((item) => {
      if (filterType !== "all" && item.report_type !== filterType) return false;
      if (filterStatus !== "all" && item.status !== filterStatus) return false;
      const itemCat = item.extracted_attributes.category || "other";
      if (activeCategory !== "all" && itemCat !== activeCategory) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.location_text.toLowerCase().includes(q) ||
        itemCat.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) =>
      sortBy === "title"
        ? a.title.localeCompare(b.title)
        : new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  }, [items, filterType, filterStatus, activeCategory, query, sortBy]);

  return (
    <section className="card" aria-labelledby="items-heading">
      <div className="subcard-header">
        <div>
          <h2 id="items-heading">Lost &amp; Found Directory</h2>
          <p className="field-hint">
            Showing {filtered.length} of {items.length} reported item(s)
          </p>
        </div>
      </div>

      <div className="directory-layout">
        <aside className="filter-sidebar" aria-label="Directory filters">
          <div className="field">
            <label htmlFor="catalog-search">
              <Search size={14} aria-hidden="true" /> Search
            </label>
            <div className="search-wrap">
              <input
                id="catalog-search"
                className="input"
                type="search"
                placeholder="Title, brand, location..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="clear-btn"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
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

          <div className="field">
            <label htmlFor="catalog-category-filter">Category</label>
            <select
              id="catalog-category-filter"
              className="select"
              value={activeCategory}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="all">All Categories ({items.length})</option>
              {categoryCounts.map(([cat, count]) => (
                <option key={cat} value={cat}>
                  {cat} ({count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="catalog-status-filter">Status</label>
            <select
              id="catalog-status-filter"
              className="select"
              value={filterStatus}
              onChange={(e) =>
                setFilterStatus(e.target.value as "all" | ItemStatus)
              }
            >
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="matched">Matched</option>
              <option value="verifying">Verifying</option>
              <option value="confirmed">Confirmed</option>
              <option value="recovered">Recovered</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="catalog-sort">Sort</label>
            <select
              id="catalog-sort"
              className="select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "newest" | "title")}
            >
              <option value="newest">Newest First</option>
              <option value="title">Title (A–Z)</option>
            </select>
          </div>
        </aside>

        <div className="directory-content">
          {loading ? (
            <p className="field-hint">Loading reported items...</p>
          ) : filtered.length === 0 ? (
            <p className="field-hint">No items match the current filter.</p>
          ) : (
            <ul className="directory-grid">
              {filtered.map((item, idx) => {
                const isPrivatePhoto =
                  !item.image_url &&
                  item.report_type === "found" &&
                  item.status !== "confirmed" &&
                  item.status !== "recovered";

                return (
                  <li
                    key={item.id}
                    className="dir-card"
                    style={{ animationDelay: `${Math.min(idx, 6) * 45}ms` }}
                  >
                    {(item.image_url || isPrivatePhoto) && (
                      <div className="dir-card-media">
                        {item.image_url ? (
                          <img src={item.image_url} alt={item.title} />
                        ) : (
                          <span className="tag">
                            <Lock size={12} aria-hidden="true" /> Photo private until ownership verified
                          </span>
                        )}
                        <span className="media-badge">
                          {item.report_type.toUpperCase()}
                        </span>
                      </div>
                    )}

                    <div className="subcard-header">
                      <strong>{item.title}</strong>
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

                    <div className="field-hint">
                      {item.location_text} •{" "}
                      {new Date(item.event_timestamp).toLocaleString()}
                    </div>

                    <pre className="mono-preview">
                      {item.extracted_attributes.normalized_summary ||
                        item.description}
                    </pre>

                    <div className="tag-row" aria-label="Extracted item attributes">
                      <span className="tag">
                        {item.extracted_attributes.category}
                      </span>
                      {item.extracted_attributes.brand && (
                        <span className="tag">
                          {item.extracted_attributes.brand}
                        </span>
                      )}
                      {item.extracted_attributes.color_palette
                        .slice(0, 2)
                        .map((color) => (
                          <span key={`${item.id}-${color}`} className="tag">
                            {color}
                          </span>
                        ))}
                    </div>

                    <div className="action-row" style={{ marginTop: "auto" }}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onRerunMatch(item.id)}
                      >
                        <Sparkles size={14} aria-hidden="true" />
                        Run AI Match Scan
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => onDeleteItem(item.id)}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        Delete Report
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
