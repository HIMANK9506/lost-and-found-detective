import type {
  ApiErrorPayload,
  CreateItemResponse,
  DeliverCodeResponse,
  HealthResponse,
  ItemPublic,
  ItemStatus,
  MatchCandidate,
  NotificationEvent,
  RecoveryRecord,
  ReportType,
  VerificationResult,
  VerificationSessionPublic,
} from "../types/api";

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

async function parseResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const body = isJson ? ((await res.json()) as unknown) : null;

  if (!res.ok) {
    const errPayload = body as ApiErrorPayload | null;
    const code = errPayload?.error?.code ?? `HTTP_${res.status}`;
    const message =
      errPayload?.error?.message ??
      `Request failed with status ${res.status}`;
    throw new ApiClientError(res.status, code, message);
  }

  return body as T;
}

export async function getHealth(): Promise<HealthResponse> {
  const res = await fetch("/health");
  return parseResponse<HealthResponse>(res);
}

export interface CreateItemInput {
  report_type: ReportType;
  title: string;
  description: string;
  location_text: string;
  event_timestamp: string;
  reporter_name: string;
  reporter_contact: string;
  latitude?: number | null;
  longitude?: number | null;
  image?: File | null;
}

export async function createItem(
  input: CreateItemInput
): Promise<CreateItemResponse> {
  const formData = new FormData();
  formData.append("report_type", input.report_type);
  formData.append("title", input.title.trim());
  formData.append("description", input.description.trim());
  formData.append("location_text", input.location_text.trim());
  formData.append("event_timestamp", input.event_timestamp);
  formData.append("reporter_name", input.reporter_name.trim());
  formData.append("reporter_contact", input.reporter_contact.trim());
  if (input.latitude != null && !Number.isNaN(input.latitude)) {
    formData.append("latitude", String(input.latitude));
  }
  if (input.longitude != null && !Number.isNaN(input.longitude)) {
    formData.append("longitude", String(input.longitude));
  }
  if (input.image) {
    formData.append("image", input.image);
  }

  const res = await fetch("/api/v1/items", {
    method: "POST",
    body: formData,
  });
  return parseResponse<CreateItemResponse>(res);
}

export async function listItems(params?: {
  report_type?: ReportType;
  status?: ItemStatus;
  q?: string;
}): Promise<{ items: ItemPublic[]; total: number }> {
  const query = new URLSearchParams();
  if (params?.report_type) query.set("report_type", params.report_type);
  if (params?.status) query.set("status", params.status);
  if (params?.q?.trim()) query.set("q", params.q.trim());

  const suffix = query.toString() ? `?${query.toString()}` : "";
  const res = await fetch(`/api/v1/items${suffix}`);
  return parseResponse<{ items: ItemPublic[]; total: number }>(res);
}

export async function deleteItem(itemId: string): Promise<{
  deleted: boolean;
  item_id: string;
  removed_matches: number;
}> {
  const res = await fetch(`/api/v1/items/${encodeURIComponent(itemId)}`, {
    method: "DELETE",
  });
  return parseResponse<{
    deleted: boolean;
    item_id: string;
    removed_matches: number;
  }>(res);
}

export async function listMatches(params?: {
  item_id?: string;
  min_confidence?: number;
}): Promise<{ matches: MatchCandidate[] }> {
  const query = new URLSearchParams();
  if (params?.item_id) query.set("item_id", params.item_id);
  if (params?.min_confidence != null) {
    query.set("min_confidence", String(params.min_confidence));
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  const res = await fetch(`/api/v1/matches${suffix}`);
  return parseResponse<{ matches: MatchCandidate[] }>(res);
}

export async function rerunMatch(itemId: string): Promise<{
  item_id: string;
  matches: MatchCandidate[];
}> {
  const res = await fetch(`/api/v1/items/${encodeURIComponent(itemId)}/match`, {
    method: "POST",
  });
  return parseResponse<{ item_id: string; matches: MatchCandidate[] }>(res);
}

export async function dismissMatch(
  matchId: string,
  reason?: string
): Promise<MatchCandidate> {
  const res = await fetch(
    `/api/v1/matches/${encodeURIComponent(matchId)}/dismiss`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reason ? { reason } : {}),
    }
  );
  return parseResponse<MatchCandidate>(res);
}

export async function startVerification(payload: {
  match_id: string;
  claimant_name: string;
  claimant_contact: string;
}): Promise<VerificationSessionPublic> {
  const res = await fetch("/api/v1/verifications/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseResponse<VerificationSessionPublic>(res);
}

export async function submitVerification(
  verificationId: string,
  answers: Array<{ question_id: string; answer: string }>
): Promise<VerificationResult> {
  const res = await fetch(
    `/api/v1/verifications/${encodeURIComponent(verificationId)}/submit`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers }),
    }
  );
  return parseResponse<VerificationResult>(res);
}

export async function deliverHandoffCode(
  verificationId: string,
  claimantContact: string
): Promise<DeliverCodeResponse> {
  const res = await fetch(
    `/api/v1/verifications/${encodeURIComponent(verificationId)}/deliver-code`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ claimant_contact: claimantContact.trim() }),
    }
  );
  return parseResponse<DeliverCodeResponse>(res);
}

export async function scheduleRecovery(payload: {
  match_id: string;
  verification_id: string;
  pickup_location: string;
  pickup_time: string;
  notes?: string;
}): Promise<RecoveryRecord> {
  const res = await fetch("/api/v1/recoveries", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseResponse<RecoveryRecord>(res);
}

export async function completeRecovery(
  recoveryId: string,
  handoffCode: string
): Promise<RecoveryRecord> {
  const res = await fetch(
    `/api/v1/recoveries/${encodeURIComponent(recoveryId)}/complete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handoff_code: handoffCode.trim() }),
    }
  );
  return parseResponse<RecoveryRecord>(res);
}

export async function listNotifications(): Promise<{
  notifications: NotificationEvent[];
}> {
  const res = await fetch("/api/v1/notifications");
  return parseResponse<{ notifications: NotificationEvent[] }>(res);
}

export function subscribeEvents(
  onEvent: (event: NotificationEvent) => void,
  onStatusChange?: (connected: boolean) => void
): () => void {
  if (typeof EventSource === "undefined") {
    return () => {};
  }
  const source = new EventSource("/api/v1/events");
  source.onopen = () => onStatusChange?.(true);
  source.onerror = () => onStatusChange?.(false);
  source.onmessage = (msg) => {
    try {
      const parsed = JSON.parse(msg.data) as NotificationEvent;
      if (parsed && parsed.id) {
        onEvent(parsed);
      }
    } catch {
      // Ignore malformed heartbeat frames
    }
  };
  return () => {
    source.close();
  };
}
