import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { App } from "../App";
import type {
  ItemPublic,
  MatchCandidate,
  VerificationResult,
  VerificationSessionPublic,
} from "../types/api";

const sampleLostItem: ItemPublic = {
  id: "itm_lost_1",
  report_type: "lost",
  status: "matched",
  title: "Black Sony WH-1000XM5 Headphones",
  description: "Lost near cafeteria window table with blue lanyard.",
  location_text: "NIAT KKH Main Cafeteria",
  latitude: null,
  longitude: null,
  event_timestamp: "2026-12-10T07:00:00Z",
  reporter_name: "Aarav",
  image_url: null,
  extracted_attributes: {
    category: "electronics",
    color_palette: ["black"],
    brand: "Sony",
    distinguishing_marks: ["blue lanyard"],
    ocr_text: ["WH-1000XM5"],
    normalized_summary: "Black Sony headphones with blue lanyard.",
  },
  created_at: "2026-12-10T07:05:00Z",
  updated_at: "2026-12-10T07:05:00Z",
};

const sampleFoundItem: ItemPublic = {
  ...sampleLostItem,
  id: "itm_found_1",
  report_type: "found",
  title: "Found Wireless Headphones",
  reporter_name: "Priya",
};

const sampleMatch: MatchCandidate = {
  id: "mch_1",
  lost_item_id: "itm_lost_1",
  found_item_id: "itm_found_1",
  lost_item: sampleLostItem,
  found_item: sampleFoundItem,
  confidence: 91,
  visual_score: 93,
  spatiotemporal_score: 88,
  match_reasons: ["Same brand/model and location"],
  status: "matched",
  created_at: "2026-12-10T07:06:00Z",
};

function mockFetchHandlers() {
  const verificationSession: VerificationSessionPublic = {
    verification_id: "ver_1",
    match_id: "mch_1",
    status: "pending_answers",
    questions: [
      {
        id: "q1",
        prompt: "What color strap or lanyard is attached?",
        hint: "Describe any accessory",
      },
    ],
    created_at: "2026-12-10T07:10:00Z",
  };

  const verificationResult: VerificationResult = {
    verification_id: "ver_1",
    match_id: "mch_1",
    status: "confirmed",
    score: 95,
    reasoning: "Specific details were corroborated.",
    handoff_code: null,
    code_delivery_channel: "private_claim_receipt",
    evaluated_at: "2026-12-10T07:12:00Z",
  };

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const jsonResponse = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    if (url.endsWith("/health")) {
      return jsonResponse({
        status: "ok",
        db_backend: "sqlite",
        gemini_configured: true,
        timestamp: "2026-12-10T07:00:00Z",
      });
    }
    if (url.includes("/api/v1/items") && (!init?.method || init.method === "GET")) {
      return jsonResponse({ items: [sampleLostItem, sampleFoundItem], total: 2 });
    }
    if (url.includes("/api/v1/items") && init?.method === "POST") {
      return jsonResponse(
        {
          item: sampleLostItem,
          matches: [sampleMatch],
          agent_trace: [
            {
              agent: "intake_agent",
              action: "Extracted attributes",
              status: "completed",
              timestamp: "2026-12-10T07:05:00Z",
            },
          ],
        },
        201
      );
    }
    if (url.includes("/api/v1/matches/mch_1/dismiss")) {
      return jsonResponse({ ...sampleMatch, status: "dismissed" }, 200);
    }
    if (url.includes("/api/v1/matches")) {
      return jsonResponse({ matches: [sampleMatch] });
    }
    if (url.includes("/api/v1/notifications")) {
      return jsonResponse({ notifications: [] });
    }
    if (url.includes("/api/v1/verifications/start")) {
      return jsonResponse(verificationSession, 201);
    }
    if (url.includes("/api/v1/verifications/ver_1/submit")) {
      return jsonResponse(verificationResult, 200);
    }
    if (url.includes("/api/v1/verifications/ver_1/deliver-code")) {
      return jsonResponse(
        {
          verification_id: "ver_1",
          handoff_code: "LF-A1B2C3D4E5F6",
          warning: "Single-use private handoff code retrieved.",
        },
        200
      );
    }
    return jsonResponse({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
  });
}

describe("The Lost & Found Detective UI", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetchHandlers());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders accessible workspace with zero axe-core WCAG violations", async () => {
    const { container } = render(<App />);
    await waitFor(() =>
      expect(screen.getAllByText(/Gemini Connected/i).length).toBeGreaterThan(0)
    );

    const axeResults = await axe.run(container);
    expect(axeResults.violations).toEqual([]);
  });

  it("toggles light and dark theme and filters directory from hero category pill", async () => {
    const user = userEvent.setup();
    render(<App />);

    const themeBtn = screen.getByRole("button", {
      name: /Switch to dark mode/i,
    });
    await user.click(themeBtn);
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await user.click(
      screen.getByRole("button", { name: /Switch to light mode/i })
    );
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    await user.click(screen.getByRole("button", { name: /^electronics$/i }));
    await waitFor(() =>
      expect(screen.getByText(/Lost & Found Directory/i)).toBeInTheDocument()
    );
    expect(screen.getByText("Found Wireless Headphones")).toBeInTheDocument();
  });

  it("supports roving tabIndex and moves focus on ArrowRight/ArrowLeft/Home/End", async () => {
    const user = userEvent.setup();
    render(<App />);

    const reportTab = screen.getByRole("tab", { name: /Report Item/i });
    const matchesTab = screen.getByRole("tab", { name: /Matches/i });
    const recoveryTab = screen.getByRole("tab", { name: /Recovery/i });

    expect(reportTab).toHaveAttribute("tabindex", "0");
    expect(matchesTab).toHaveAttribute("tabindex", "-1");

    reportTab.focus();
    await user.keyboard("{ArrowRight}");
    expect(matchesTab).toHaveFocus();
    expect(matchesTab).toHaveAttribute("tabindex", "0");
    expect(reportTab).toHaveAttribute("tabindex", "-1");

    await user.keyboard("{End}");
    expect(recoveryTab).toHaveFocus();
    expect(recoveryTab).toHaveAttribute("tabindex", "0");

    await user.keyboard("{Home}");
    expect(reportTab).toHaveFocus();
  });

  it("validates short description before submitting intake form", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(screen.getByLabelText(/Item Title/i), "Blue Wallet");
    await user.type(screen.getByLabelText(/Detailed Description/i), "short");
    await user.type(screen.getByLabelText(/^Location$/i), "Library");
    await user.type(screen.getByLabelText(/Your Name/i), "Riya");
    await user.type(
      screen.getByLabelText(/Contact Email or Handle/i),
      "riya@example.com"
    );
    await user.click(
      screen.getByRole("button", { name: /Submit & Run Detective Agent/i })
    );

    expect(
      screen.getByText(/Description must be at least 10 characters/i)
    ).toBeInTheDocument();
  });

  it("completes intake, verification, private code retrieval, and Escape modal close", async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.type(
      screen.getByLabelText(/Item Title/i),
      "Black Sony WH-1000XM5 Headphones"
    );
    await user.type(
      screen.getByLabelText(/Detailed Description/i),
      "Matte black Sony headphones with a blue lanyard attached."
    );
    await user.type(
      screen.getByLabelText(/^Location$/i),
      "NIAT KKH Main Cafeteria"
    );
    await user.type(screen.getByLabelText(/Your Name/i), "Aarav");
    await user.type(
      screen.getByLabelText(/Contact Email or Handle/i),
      "aarav@example.com"
    );
    await user.click(
      screen.getByRole("button", { name: /Submit & Run Detective Agent/i })
    );

    await waitFor(() =>
      expect(screen.getByText(/91% Match/i)).toBeInTheDocument()
    );

    await user.click(screen.getByRole("button", { name: /Verify Ownership/i }));
    await user.type(
      screen.getByLabelText(/Claimant Contact/i),
      "aarav@example.com"
    );
    await user.click(
      screen.getByRole("button", { name: /Generate Verification Questions/i })
    );

    await waitFor(() =>
      expect(
        screen.getByLabelText(/What color strap or lanyard is attached/i)
      ).toBeInTheDocument()
    );

    await user.type(
      screen.getByLabelText(/What color strap or lanyard is attached/i),
      "Blue lanyard"
    );
    await user.click(screen.getByRole("button", { name: /Submit Answers/i }));

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /Retrieve Private Handoff Code/i })
      ).toBeInTheDocument()
    );

    await user.click(
      screen.getByRole("button", { name: /Retrieve Private Handoff Code/i })
    );

    await waitFor(() =>
      expect(screen.getByText(/LF-A1B2C3D4E5F6/i)).toBeInTheDocument()
    );

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    );
  });
});
