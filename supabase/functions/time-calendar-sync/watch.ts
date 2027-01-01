import { calendarWatchToken } from "../../calendar-credentials.ts";
import { GoogleCalendarError } from "./google.ts";
import type { GoogleCalendarClient } from "./google.ts";
import type { CalendarChannel, CalendarClaim, CalendarStore } from "./store.ts";

const MAX_RENEWAL_LEAD = 48 * 60 * 60 * 1000;

function due(channel: CalendarChannel | undefined, now: number): boolean {
  if (!channel) return true;
  const expires = Date.parse(channel.expires_at);
  const started = Date.parse(channel.registered_at);
  const lead = Math.min(MAX_RENEWAL_LEAD, (expires - started) / 4);
  return expires - now <= lead;
}

export async function maintainCalendarWatch(options: {
  store: CalendarStore;
  google: GoogleCalendarClient;
  accountId: string;
  calendars: CalendarClaim[];
  watchRoster: boolean;
  publicUrl: string;
  secret: string;
  now: () => number;
  hasTime: () => boolean;
  newId?: () => string;
}): Promise<void> {
  const { store, google, accountId } = options;
  const newId = options.newId ?? (() => crypto.randomUUID());
  const address = new URL("/api/time/calendar/webhook", options.publicUrl);
  if (address.protocol !== "https:") return;
  const channels = await store.channels(accountId);
  const targets = options.watchRoster ? [null, ...options.calendars] : options.calendars;

  for (const target of targets) {
    if (!options.hasTime()) return;
    const calendarId = target?.id ?? null;
    const old = channels.find((channel) => channel.calendar_id === calendarId);
    if (!due(old, options.now())) continue;

    const id = newId();
    const token = await calendarWatchToken(id, options.secret);
    let watch;
    try {
      watch = await google.watch(target?.provider_calendar_id ?? null, id, token, address.href);
    } catch (error) {
      // Polling remains active when Google cannot reach this instance.
      if (error instanceof GoogleCalendarError && (error.status === 403 || error.status === 404))
        continue;
      return;
    }
    try {
      await store.setChannel(accountId, {
        channel_id: id,
        calendar_id: calendarId,
        resource_id: watch.resourceId,
        expires_at: new Date(watch.expiration).toISOString(),
      });
    } catch (error) {
      await google.stopChannel(id, watch.resourceId).catch(() => undefined);
      throw error;
    }

    if (old && Date.parse(old.expires_at) > options.now()) {
      // Register first so that a failed renewal can leave the prior channel useful.
      await google.stopChannel(old.channel_id, old.resource_id).catch(() => undefined);
    }
  }
}
