import { expect, it } from "vitest";
import {
  noticePayload,
  parseTimeRoute,
  snoozeAt,
  notificationHref,
  timerNoticeTitle,
} from "./time-notice-model";

const planId = "1c6754c7-fc1c-4c33-8592-8d817b719c7f";

it("opens a valid reminder in its own date and leaves malformed dates out of the planner", () => {
  const href = notificationHref({
    type: "plan.reminder",
    entity_id: planId,
    payload: { plan_date: "2028-02-29" },
  });
  expect(href).toBe(`/time?section=planner&plan=${planId}&date=2028-02-29`);
  expect(parseTimeRoute(new URL(href!, "https://orbit.test").search)).toEqual({
    section: "planner",
    id: planId,
    date: "2028-02-29",
  });
  expect(parseTimeRoute(`?section=planner&plan=${planId}&date=2026-02-29`)).toEqual({
    section: "planner",
  });
});

it("does not offer a snooze that reaches the reminder expiration boundary", () => {
  const now = Date.parse("2028-02-29T10:00:00Z");
  const notification = { expires_at: "2028-02-29T10:10:00Z", resolved_at: null };
  expect(snoozeAt(notification, 5, now)).toBe("2028-02-29T10:05:00.000Z");
  expect(snoozeAt(notification, 10, now)).toBeUndefined();
  expect(
    snoozeAt({ ...notification, resolved_at: "2028-02-29T09:00:00Z" }, 5, now),
  ).toBeUndefined();
});

it("routes a draft notification to review without requesting a decision", () => {
  const href = notificationHref({ type: "draft.awaiting", entity_id: planId, payload: {} });
  expect(href).toBe(`/time?section=drafts&draft=${planId}`);
  expect(parseTimeRoute(new URL(href!, "https://orbit.test").search)).toEqual({
    section: "drafts",
    id: planId,
  });
});

it.each(["today", "inbox", "reports"] as const)(
  "routes directly to the %s destination",
  (section) => {
    expect(parseTimeRoute(`?section=${section}&date=2028-02-29`)).toEqual({ section });
  },
);

it("preserves safe route fallbacks when a planner or draft target is invalid", () => {
  expect(parseTimeRoute("?section=unknown")).toBeUndefined();
  expect(parseTimeRoute("?section=drafts")).toEqual({ section: "drafts" });
  expect(parseTimeRoute("?section=drafts&draft=broken")).toEqual({ section: "drafts" });
  expect(parseTimeRoute("?section=planner&date=2028-02-29")).toEqual({
    section: "planner",
    date: "2028-02-29",
  });
  expect(parseTimeRoute("?section=planner&date=2028-02-29&plan=broken")).toEqual({
    section: "planner",
    date: "2028-02-29",
  });
  for (const date of [
    "2028-02-29T10:00:00Z",
    "x2028-02-29",
    "2028-2-29",
    "2028-02-29x",
    "2028-13-02",
    "+010000-01-01",
    "2028-02-30",
  ]) {
    expect(parseTimeRoute(`?section=planner&date=${encodeURIComponent(date)}`)).toEqual({
      section: "planner",
    });
  }
});

it("allows only an actual reminder with both a valid plan and date to target the planner", () => {
  const notice = { type: "plan.reminder", entity_id: planId, payload: { plan_date: "2028-02-29" } };
  expect(notificationHref({ ...notice, entity_id: "broken" })).toBeUndefined();
  expect(notificationHref({ ...notice, type: "system.unrelated" })).toBeUndefined();
  expect(notificationHref({ ...notice, payload: { plan_date: 20280229 } })).toBeUndefined();
  expect(
    notificationHref({ ...notice, payload: { plan_date: { toString: "2028-02-29" } } }),
  ).toBeUndefined();
  expect(notificationHref({ ...notice, payload: ["2028-02-29"] })).toBeUndefined();
  expect(
    notificationHref({ ...notice, type: "draft.awaiting", entity_id: "broken" }),
  ).toBeUndefined();
  for (const payload of [null, 1, "message", [1, 2]]) expect(noticePayload(payload)).toEqual({});
  expect(noticePayload(notice.payload)).toEqual(notice.payload);
});

it.each([
  ["timer.forgotten", "forgottenTimer"],
  ["timer.midnight", "midnightTimer"],
  ["timer.auto_stopped", "stoppedTimer"],
] as const)("opens Today for the %s timer notification", (type, title) => {
  expect(timerNoticeTitle(type)).toBe(title);
  expect(notificationHref({ type, entity_id: planId, payload: null })).toBe("/time?section=today");
});

it("keeps the digest destination and rejects zero or negative snoozes", () => {
  expect(notificationHref({ type: "plan.morning_digest", entity_id: planId, payload: {} })).toBe(
    "/time?section=today",
  );
  expect(timerNoticeTitle("timer.started")).toBeUndefined();
  const notification = { expires_at: null, resolved_at: null };
  const now = Date.parse("2028-02-29T10:00:00Z");
  expect(snoozeAt(notification, 0, now)).toBeUndefined();
  expect(snoozeAt(notification, -5, now)).toBeUndefined();
  expect(snoozeAt(notification, 1, now)).toBe("2028-02-29T10:01:00.000Z");
});
