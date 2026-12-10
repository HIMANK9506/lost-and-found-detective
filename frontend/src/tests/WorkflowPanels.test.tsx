import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ItemsCatalog } from "../components/ItemsCatalog";
import { MatchesBoard } from "../components/MatchesBoard";
import { NotificationsFeed } from "../components/NotificationsFeed";
import { RecoveryPanel } from "../components/RecoveryPanel";
import type {
  ItemPublic,
  MatchCandidate,
  RecoveryRecord,
  VerificationResult,
} from "../types/api";

const lostItem: ItemPublic = {
  id: "itm_l1",
  report_type: "lost",
  status: "confirmed",
  title: "Silver MacBook Pro 14",
  description: "Lost in Auditorium B with sticker on lid.",
  location_text: "Auditorium B",
  latitude: null,
  longitude: null,
  event_timestamp: "2026-12-10T08:00:00Z",
  reporter_name: "Kiran",
  image_url: null,
  extracted_attributes: {
    category: "electronics",
    color_palette: ["silver"],
    brand: "Apple",
    distinguishing_marks: ["rocket sticker"],
    ocr_text: [],
    normalized_summary: "Silver Apple MacBook Pro 14 with rocket sticker.",
  },
  created_at: "2026-12-10T08:05:00Z",
  updated_at: "2026-12-10T08:05:00Z",
};

const foundItem: ItemPublic = {
  ...lostItem,
  id: "itm_f1",
  report_type: "found",
  status: "open",
  title: "Found Laptop near Auditorium",
  reporter_name: "Meera",
};

const match: MatchCandidate = {
  id: "mch_9",
  lost_item_id: "itm_l1",
  found_item_id: "itm_f1",
  lost_item: lostItem,
  found_item: foundItem,
  confidence: 94,
  visual_score: 95,
  spatiotemporal_score: 92,
  match_reasons: ["Brand and rocket sticker match"],
  status: "matched",
  created_at: "2026-12-10T08:10:00Z",
};

const verification: VerificationResult = {
  verification_id: "ver_9",
  match_id: "mch_9",
  status: "confirmed",
  score: 96,
  reasoning: "Confirmed sticker and serial hint.",
  handoff_code: null,
  code_delivery_channel: "private_claim_receipt",
  evaluated_at: "2026-12-10T08:15:00Z",
};

describe("Catalog, Matches, Recovery, and Notifications components", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("filters items, triggers match scan, and deletes a report", async () => {
    const user = userEvent.setup();
    const onRerunMatch = vi.fn();
    const onDeleteItem = vi.fn();

    render(
      <ItemsCatalog
        items={[lostItem, foundItem]}
        loading={false}
        onRerunMatch={onRerunMatch}
        onDeleteItem={onDeleteItem}
      />
    );

    await user.selectOptions(
      screen.getByLabelText(/Filter by Type/i),
      "found"
    );
    expect(screen.getByText("Found Laptop near Auditorium")).toBeInTheDocument();
    expect(
      screen.getByText(/Photo private until ownership verified/i)
    ).toBeInTheDocument();
    expect(screen.queryByText("Silver MacBook Pro 14")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Run AI Match Scan/i }));
    expect(onRerunMatch).toHaveBeenCalledWith("itm_f1");

    await user.click(screen.getByRole("button", { name: /Delete Report/i }));
    expect(onDeleteItem).toHaveBeenCalledWith("itm_f1");
  });

  it("allows dismissing a match candidate during manual review", async () => {
    const user = userEvent.setup();
    const onDismissMatch = vi.fn();

    render(
      <MatchesBoard
        matches={[match]}
        loading={false}
        onRefreshMatches={vi.fn()}
        onStartVerification={vi.fn()}
        onDismissMatch={onDismissMatch}
      />
    );

    expect(screen.getByRole("progressbar")).toHaveAttribute(
      "aria-valuenow",
      "94"
    );
    await user.click(screen.getByRole("button", { name: /Not a Match/i }));
    expect(onDismissMatch).toHaveBeenCalledWith("mch_9");
  });

  it("schedules and completes recovery handoff with retrieved code", async () => {
    const user = userEvent.setup();
    const scheduled: RecoveryRecord = {
      id: "rec_1",
      match_id: "mch_9",
      verification_id: "ver_9",
      status: "scheduled",
      pickup_location: "NIAT KKH Security Desk, Ground Floor",
      pickup_time: "2026-12-10T10:30:00Z",
      handoff_code: null,
      code_hint: "LF-************",
      notes: "Bring ID",
      updated_at: "2026-12-10T08:20:00Z",
    };
    const completed: RecoveryRecord = {
      ...scheduled,
      status: "recovered",
    };

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target.endsWith("/complete")) {
        return new Response(JSON.stringify(completed), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(scheduled), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const onScheduled = vi.fn();
    const onCompleted = vi.fn();

    const { rerender } = render(
      <RecoveryPanel
        confirmedVerifications={[
          { match, result: verification, retrievedCode: "LF-77118899AABB" },
        ]}
        recoveries={[]}
        onRecoveryScheduled={onScheduled}
        onRecoveryCompleted={onCompleted}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /Schedule Safe Handoff/i })
    );
    await waitFor(() => expect(onScheduled).toHaveBeenCalledWith(scheduled));

    rerender(
      <RecoveryPanel
        confirmedVerifications={[
          { match, result: verification, retrievedCode: "LF-77118899AABB" },
        ]}
        recoveries={[scheduled]}
        onRecoveryScheduled={onScheduled}
        onRecoveryCompleted={onCompleted}
      />
    );

    const input = screen.getByLabelText(
      /Enter handoff code for recovery rec_1/i
    );
    if ((input as HTMLInputElement).value !== "LF-77118899AABB") {
      await user.clear(input);
      await user.type(input, "LF-77118899AABB");
    }
    await user.click(screen.getByRole("button", { name: /Mark Recovered/i }));
    await waitFor(() => expect(onCompleted).toHaveBeenCalledWith(completed));
  });

  it("renders agent trace and live notifications feed", () => {
    render(
      <NotificationsFeed
        sseConnected={true}
        agentTrace={[
          {
            agent: "verifier_agent",
            action: "Generated 2 non-leading questions",
            status: "completed",
            timestamp: "2026-12-10T08:10:00Z",
          },
        ]}
        notifications={[
          {
            id: "ntf_1",
            type: "match_found",
            title: "Potential Match Found",
            message: "94% confidence match detected.",
            item_id: "itm_l1",
            match_id: "mch_9",
            timestamp: "2026-12-10T08:11:00Z",
          },
        ]}
      />
    );

    expect(screen.getByText("SSE Live")).toBeInTheDocument();
    expect(screen.getByText(/verifier_agent/i)).toBeInTheDocument();
    expect(screen.getByText("Potential Match Found")).toBeInTheDocument();
  });
});
