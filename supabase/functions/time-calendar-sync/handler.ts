import { createClient } from "@supabase/supabase-js";
import { calendarKeyring } from "../../calendar-credentials.ts";
import { calendarStore } from "./store.ts";
import type { CalendarStore } from "./store.ts";
import { runCalendarWorker } from "./worker.ts";
import type { CalendarWorkerOptions } from "./worker.ts";

function sameSecret(input: string | null, expected: string | undefined): boolean {
  if (!input || !expected || input.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= input.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

function calendarPublicUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const url = new URL(raw);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
    throw new Error("Invalid calendar public URL");
  return url.origin;
}

export function createCalendarSyncHandler(
  deps: {
    env?: (key: string) => string | undefined;
    connect?: (url: string, key: string, workerId: string) => CalendarStore;
    run?: (store: CalendarStore, options: CalendarWorkerOptions) => Promise<unknown[]>;
  } = {},
) {
  const env = deps.env ?? ((key) => Deno.env.get(key));
  const connect =
    deps.connect ??
    ((url, key, workerId) =>
      calendarStore(
        createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false },
        }),
        workerId,
      ));
  const run = deps.run ?? runCalendarWorker;

  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return new Response(null, { status: 200 });
    if (request.method !== "POST")
      return Response.json({ error: "method_not_allowed" }, { status: 405 });
    const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
    const cronSecret = env("TIME_CALENDAR_CRON_SECRET");
    if (
      !sameSecret(request.headers.get("Authorization"), serviceKey && `Bearer ${serviceKey}`) &&
      !sameSecret(request.headers.get("X-Time-Calendar-Token"), cronSecret)
    ) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (!["true", "1"].includes(env("TIME_CALENDAR_ENABLED") ?? ""))
      return Response.json({ processed: 0 });
    const url = env("SUPABASE_URL");
    const clientId = env("GOOGLE_CALENDAR_CLIENT_ID");
    const clientSecret = env("GOOGLE_CALENDAR_CLIENT_SECRET");
    const keyConfig = env("TIME_CALENDAR_TOKEN_KEYS");
    if (!url || !serviceKey || !clientId || !clientSecret || !keyConfig) {
      return Response.json({ error: "calendar_configuration_error" }, { status: 503 });
    }
    try {
      const options = {
        clientId,
        clientSecret,
        keys: calendarKeyring(keyConfig),
        publicUrl: calendarPublicUrl(env("TIME_CALENDAR_PUBLIC_URL")),
        watchSecret: env("TIME_CALENDAR_WATCH_SECRET"),
      };
      const statuses = await run(connect(url, serviceKey, crypto.randomUUID()), options);
      return Response.json({ processed: statuses.length });
    } catch {
      return Response.json({ error: "calendar_worker_error" }, { status: 503 });
    }
  };
}
