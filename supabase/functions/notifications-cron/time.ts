import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../_shared/database.types.ts";

type TimeDelivery =
  Database["public"]["Functions"]["time_claim_notification_deliveries"]["Returns"][number];
type PushClient = {
  sendNotification(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: Record<string, unknown>,
  ): Promise<unknown>;
};

export function timePush(delivery: TimeDelivery, now: Date) {
  const ru = delivery.locale === "ru";
  const data =
    delivery.payload && typeof delivery.payload === "object" && !Array.isArray(delivery.payload)
      ? delivery.payload
      : {};
  const root = "/time";
  let url = root + "?section=inbox";
  let tag = "time:" + delivery.notification_id;
  let title = ru ? "Уведомление из «Времени»" : "Time notification";
  let body = "";
  if (delivery.notification_type === "plan.reminder") {
    const starts = typeof data.starts_at === "string" ? new Date(data.starts_at) : now;
    const start = Number.isFinite(starts.getTime()) ? starts : now;
    const clock = new Intl.DateTimeFormat(delivery.locale, {
      timeZone: delivery.time_zone,
      hour: "numeric",
      minute: "2-digit",
    }).format(start);
    const minutes = Math.max(0, Math.ceil((start.getTime() - now.getTime()) / 60_000));
    title = typeof data.title === "string" ? data.title : ru ? "Запланировано" : "Scheduled";
    const relative = minutes
      ? ru
        ? `через ${minutes} мин`
        : `in ${minutes} min`
      : ru
        ? "начинается сейчас"
        : "starts now";
    body = [typeof data.project === "string" ? data.project : "", `${clock} · ${relative}`]
      .filter(Boolean)
      .join(" · ");
    const query = new URLSearchParams({
      section: "planner",
      plan: delivery.entity_id,
    });
    if (typeof data.plan_date === "string") query.set("date", data.plan_date);
    url = root + "?" + query;
    tag = "time:plan:" + delivery.entity_id;
  } else if (delivery.notification_type === "plan.morning_digest") {
    title = ru ? "План на сегодня" : "Today’s plan";
    body = ru
      ? `Запланировано: ${data.planned ?? 0} · просрочено: ${data.overdue ?? 0}`
      : `Scheduled: ${data.planned ?? 0} · overdue: ${data.overdue ?? 0}`;
    url = root + "?section=today";
  } else if (delivery.notification_type === "system.test_notification") {
    title = ru ? "Проверка уведомлений" : "Test notification";
    body = ru ? "Уведомления «Времени» работают." : "Time notifications are working.";
  } else if (delivery.notification_type.startsWith("timer.")) {
    const stopped = delivery.notification_type === "timer.auto_stopped";
    const midnight = delivery.notification_type === "timer.midnight";
    title = stopped
      ? ru
        ? "Таймер остановлен автоматически"
        : "Timer stopped automatically"
      : midnight
        ? ru
          ? "Таймер идёт после полуночи"
          : "Timer running past midnight"
        : ru
          ? "Таймер всё ещё идёт"
          : "Timer still running";
    const task = typeof data.title === "string" ? data.title : "";
    body = [task, stopped ? (ru ? "Проверьте записанное время." : "Review the recorded time.") : ""]
      .filter(Boolean)
      .join(" · ");
    url = root + "?section=today";
    if (typeof data.group_id === "string") tag = "time:timer:" + data.group_id;
  }
  if (delivery.hide_content) {
    title = ru ? "Уведомление из «Времени»" : "Time notification";
    body = "";
  }
  return {
    id: delivery.notification_id,
    type: "time",
    title,
    body,
    url,
    tag,
    scheduledAt: now.toISOString(),
  };
}

function removedSubscription(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    (error.statusCode === 404 || error.statusCode === 410)
  );
}

export async function deliverTimePushes(
  db: SupabaseClient<Database>,
  push: PushClient,
  now: Date,
  clock: () => Date = () => new Date(),
) {
  const { data: deliveries, error } = await db.rpc("time_claim_notification_deliveries", {
    p_now: now.toISOString(),
  });
  if (error) throw new Error("Time notification claim failed");
  for (const delivery of deliveries ?? []) {
    const { data: subscriptions, error: subscriptionsError } = await db
      .from("push_subscriptions")
      .select("endpoint,p256dh,auth")
      .eq("auth_user_id", delivery.auth_user_id);
    const sentAt = clock();
    const ttl = delivery.expires_at
      ? Math.ceil((Date.parse(delivery.expires_at) - sentAt.getTime()) / 1000)
      : 3600;
    let sent = false;
    let failed = Boolean(subscriptionsError) || ttl <= 0;
    if (ttl > 0) {
      const payload = JSON.stringify({
        notifications: [timePush(delivery, sentAt)],
      });
      for (const subscription of subscriptions ?? []) {
        try {
          await push.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            payload,
            { TTL: Math.min(ttl, 3600) },
          );
          sent = true;
        } catch (error) {
          if (removedSubscription(error)) {
            await db.from("push_subscriptions").delete().eq("endpoint", subscription.endpoint);
          } else {
            failed = true;
          }
        }
      }
    }
    const outcome =
      failed && (delivery.attempt < 3 || !sent) ? "failed" : sent ? "sent" : "no_subscription";
    const { error: finishError } = await db.rpc("time_finish_notification_delivery", {
      p_delivery_id: delivery.delivery_id,
      p_attempt: delivery.attempt,
      p_outcome: outcome,
      p_now: clock().toISOString(),
    });
    if (finishError) {
      throw new Error("Time notification delivery status could not be saved");
    }
  }
}
