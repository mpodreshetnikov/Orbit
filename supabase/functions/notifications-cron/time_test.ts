// deno-lint-ignore-file require-await
import { assertEquals } from "std/assert/assert-equals";
import { deliverTimePushes, timePush } from "./time.ts";

const now = new Date("2099-01-02T10:00:20Z");
const reminder = {
  delivery_id: "delivery",
  notification_id: "reminder",
  auth_user_id: "owner",
  notification_type: "plan.reminder",
  entity_id: "meeting",
  payload: {
    title: "Sprint planning",
    project: "Orbit",
    starts_at: "2099-01-02T10:30:00Z",
    plan_date: "2099-01-02",
    offset_minutes: 30,
  },
  locale: "en",
  time_zone: "America/New_York",
  hide_content: false,
  attempt: 1,
  expires_at: "2099-01-02T10:30:00Z",
};

Deno.test("Time reminder uses the recipient zone and a stable slot destination", () => {
  const push = timePush(reminder, now);
  assertEquals(push.title, "Sprint planning");
  assertEquals(/Orbit · 5:30.*in 30 min/.test(push.body), true);
  assertEquals(push.tag, "time:plan:meeting");
  assertEquals(push.url, "/time?section=planner&plan=meeting&date=2099-01-02");
});

Deno.test("Time push hides the slot and project when content is disabled", () => {
  const push = timePush({ ...reminder, locale: "ru", hide_content: true }, now);
  assertEquals(push.title, "Уведомление из «Времени»");
  assertEquals(push.body, "");
  assertEquals(push.tag, "time:plan:meeting");
});

Deno.test("Time morning digest links to Today and names both counts", () => {
  const push = timePush(
    {
      ...reminder,
      notification_type: "plan.morning_digest",
      payload: { planned: 2, overdue: 3 },
      locale: "ru",
    },
    now,
  );
  assertEquals(push.url, "/time?section=today");
  assertEquals(push.body, "Запланировано: 2 · просрочено: 3");
});

Deno.test(
  "Time transport sends only claimed notifications, cleans stale endpoints and records a retry",
  async () => {
    const delivered: Array<{ endpoint: string; payload: string; ttl: unknown }> = [];
    const deleted: string[] = [];
    const finished: unknown[] = [];
    let claims = 0;
    const db = {
      rpc: async (method: string, args: unknown) => {
        if (method === "time_claim_notification_deliveries") {
          claims++;
          return { data: claims === 1 ? [reminder] : [], error: null };
        }
        if (method === "time_finish_notification_delivery") finished.push(args);
        return { data: null, error: null };
      },
      from: () => ({
        select: () => ({
          eq: async () => ({
            data: [
              {
                id: "obsolete",
                endpoint: "stale",
                p256dh: "key",
                auth: "auth",
              },
              {
                id: "active",
                endpoint: "working",
                p256dh: "key",
                auth: "auth",
              },
              {
                id: "retry",
                endpoint: "unavailable",
                p256dh: "key",
                auth: "auth",
              },
            ],
            error: null,
          }),
        }),
        delete: () => ({
          eq: async (_key: string, id: string) => {
            deleted.push(id);
            return { error: null };
          },
        }),
      }),
    } as unknown as Parameters<typeof deliverTimePushes>[0];
    const push = {
      sendNotification: async (
        subscription: { endpoint: string },
        payload: string,
        options?: Record<string, unknown>,
      ) => {
        if (subscription.endpoint === "stale") throw { statusCode: 410 };
        if (subscription.endpoint === "unavailable") {
          throw new Error("temporary fixture error");
        }
        delivered.push({
          endpoint: subscription.endpoint,
          payload,
          ttl: options?.TTL,
        });
      },
    };
    await deliverTimePushes(db, push, now, () => now);
    assertEquals(claims, 2);
    assertEquals(deleted, ["obsolete"]);
    assertEquals(delivered, [
      {
        endpoint: "working",
        payload: JSON.stringify({ notifications: [timePush(reminder, now)] }),
        ttl: 1780,
      },
    ]);
    assertEquals(finished, [
      {
        p_delivery_id: "delivery",
        p_attempt: 1,
        p_outcome: "failed",
        p_now: now.toISOString(),
      },
    ]);
  },
);

Deno.test("a short claim still checks the bounded second batch for due reminders", async () => {
  let claims = 0;
  const delivered: string[] = [];
  const db = {
    rpc: async (method: string) => {
      if (method === "time_claim_notification_deliveries") {
        claims++;
        return { data: claims === 1 ? [] : [reminder], error: null };
      }
      return { data: null, error: null };
    },
    from: () => ({
      select: () => ({
        eq: async () => ({
          data: [{ id: "active", endpoint: "working", p256dh: "key", auth: "auth" }],
          error: null,
        }),
      }),
    }),
  } as unknown as Parameters<typeof deliverTimePushes>[0];
  const push = {
    sendNotification: async (subscription: { endpoint: string }) => {
      delivered.push(subscription.endpoint);
    },
  };

  await deliverTimePushes(db, push, now, () => now);
  assertEquals(claims, 2);
  assertEquals(delivered, ["working"]);
});
