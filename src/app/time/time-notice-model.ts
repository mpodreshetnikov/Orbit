import type { TimeNotice } from "@/hooks/use-time-notices";

export type TimeRoute =
  | { section: "planner"; id?: string; date?: string }
  | { section: "drafts"; id?: string }
  | { section: "today" | "inbox" | "reports" };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value;
}

export function parseTimeRoute(search: string): TimeRoute | undefined {
  const params = new URLSearchParams(search);
  const section = params.get("section");
  if (section === "today" || section === "inbox" || section === "reports") return { section };
  if (section === "drafts") {
    const id = params.get("draft");
    return { section, ...(id && uuid.test(id) ? { id } : {}) };
  }
  if (section !== "planner") return undefined;
  const date = params.get("date");
  const id = params.get("plan");
  if (!isDate(date)) return { section };
  return { section, date, ...(id && uuid.test(id) ? { id } : {}) };
}

export function noticePayload(payload: TimeNotice["payload"]) {
  return payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {};
}

export function notificationHref({
  type,
  entity_id,
  payload,
}: Pick<TimeNotice, "type" | "entity_id" | "payload">) {
  if (type === "plan.morning_digest" || timerNoticeTitle(type)) return "/time?section=today";
  if (type.startsWith("draft.") && uuid.test(entity_id))
    return `/time?section=drafts&draft=${entity_id}`;
  const { plan_date } = noticePayload(payload);
  if (type === "plan.reminder" && uuid.test(entity_id) && isDate(plan_date)) {
    return `/time?${new URLSearchParams({ section: "planner", plan: entity_id, date: plan_date })}`;
  }
  return undefined;
}

export function snoozeAt(
  notice: Pick<TimeNotice, "expires_at" | "resolved_at">,
  minutes: number,
  now = Date.now(),
) {
  const at = now + minutes * 60_000;
  if (
    notice.resolved_at ||
    minutes <= 0 ||
    (notice.expires_at && at >= Date.parse(notice.expires_at))
  )
    return undefined;
  return new Date(at).toISOString();
}

export function timerNoticeTitle(type: string) {
  switch (type) {
    case "timer.forgotten":
      return "forgottenTimer";
    case "timer.midnight":
      return "midnightTimer";
    case "timer.auto_stopped":
      return "stoppedTimer";
    default:
      return undefined;
  }
}
