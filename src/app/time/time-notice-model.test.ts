import { expect, it } from "vitest";
import { parseTimeRoute, snoozeAt, notificationHref } from "./time-notice-model";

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
