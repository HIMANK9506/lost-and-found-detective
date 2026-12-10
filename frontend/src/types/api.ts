export type ReportType = "lost" | "found";

export type ItemStatus =
  | "open"
  | "matched"
  | "verifying"
  | "confirmed"
  | "recovered";

export type MatchStatus = ItemStatus | "dismissed";

export type VerificationStatus =
  | "pending_answers"
  | "confirmed"
  | "needs_review"
  | "rejected";

export type RecoveryStatus = "scheduled" | "recovered";

export type NotificationType =
  | "item_ingested"
  | "match_found"
  | "verification_started"
  | "verification_result"
  | "recovery_scheduled"
  | "item_recovered";

export interface ExtractedAttributes {
  category: string;
  color_palette: string[];
  brand: string | null;
  distinguishing_marks: string[];
  ocr_text: string[];
  normalized_summary: string;
}

export interface ItemPublic {
  id: string;
  report_type: ReportType;
  status: ItemStatus;
  title: string;
  description: string;
  location_text: string;
  latitude: number | null;
  longitude: number | null;
  event_timestamp: string;
  reporter_name: string;
  image_url: string | null;
  extracted_attributes: ExtractedAttributes;
  created_at: string;
  updated_at: string;
}

export interface MatchCandidate {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  lost_item: ItemPublic;
  found_item: ItemPublic;
  confidence: number;
  visual_score: number;
  spatiotemporal_score: number;
  match_reasons: string[];
  status: MatchStatus;
  created_at: string;
}

export interface AgentStep {
  agent: string;
  action: string;
  status: string;
  timestamp: string;
}

export interface VerificationQuestion {
  id: string;
  prompt: string;
  hint: string | null;
}

export interface VerificationSessionPublic {
  verification_id: string;
  match_id: string;
  status: VerificationStatus;
  questions: VerificationQuestion[];
  created_at: string;
}

export interface VerificationResult {
  verification_id: string;
  match_id: string;
  status: VerificationStatus;
  score: number;
  reasoning: string;
  handoff_code: string | null;
  code_delivery_channel?: string | null;
  evaluated_at: string;
}

export interface DeliverCodeResponse {
  verification_id: string;
  handoff_code: string;
  warning: string;
}

export interface RecoveryRecord {
  id: string;
  match_id: string;
  verification_id: string;
  status: RecoveryStatus;
  pickup_location: string;
  pickup_time: string;
  handoff_code: string | null;
  code_hint?: string | null;
  notes: string | null;
  updated_at: string;
}

export interface NotificationEvent {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  item_id: string | null;
  match_id: string | null;
  timestamp: string;
}

export interface HealthResponse {
  status: string;
  db_backend: "sqlite" | "firestore";
  gemini_configured: boolean;
  timestamp: string;
}

export interface CreateItemResponse {
  item: ItemPublic;
  matches: MatchCandidate[];
  agent_trace: AgentStep[];
}

export interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}
