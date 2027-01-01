import { timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { calendarWatchToken } from "../../../../../../supabase/calendar-credentials";

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function accepted(): Response {
  return new Response(null, { status: 204 });
}

export async function POST(request: Request): Promise<Response> {
  const enabled = ["true", "1"].includes(process.env.TIME_CALENDAR_ENABLED ?? "");
  const secret = process.env.TIME_CALENDAR_WATCH_SECRET;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!enabled || !secret || !url || !serviceKey) return accepted();

  const state = request.headers.get("X-Goog-Resource-State");
  const channelId = request.headers.get("X-Goog-Channel-ID");
  const token = request.headers.get("X-Goog-Channel-Token");
  const resourceId = request.headers.get("X-Goog-Resource-ID");
  const messageNumber = request.headers.get("X-Goog-Message-Number");
  const contentLength = request.headers.get("Content-Length");
  if (state !== "exists" && state !== "not_exists") return accepted();
  if (
    !channelId ||
    !UUID.test(channelId) ||
    !token ||
    !/^[a-f0-9]{64}$/.test(token) ||
    !resourceId ||
    resourceId.length > 1024 ||
    !messageNumber ||
    !/^\d{1,20}$/.test(messageNumber) ||
    (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > 1024))
  ) {
    return accepted();
  }

  const expected = await calendarWatchToken(channelId, secret);
  if (!timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return accepted();

  try {
    const supabase = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const result = await supabase.rpc("time_calendar_accept_webhook", {
      p_channel_id: channelId,
      p_resource_id: resourceId,
      p_message_number: messageNumber,
    });
    if (result.error) return new Response(null, { status: 503 });
    return accepted();
  } catch {
    return new Response(null, { status: 503 });
  }
}
