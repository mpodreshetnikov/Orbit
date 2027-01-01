import type { EncryptedCalendarCredential } from "../../calendar-credentials.ts";
import type { CalendarEvent, CalendarSnapshot } from "./events.ts";

export interface CalendarSettings {
  backfill_days?: number;
  import_declined?: boolean;
}

export interface CalendarDateRange {
  window_from: string;
  window_to: string;
}

export interface CalendarClaim {
  id: string;
  provider_calendar_id: string;
  time_zone: string | null;
  access_role: string;
  sync_token: string | null;
  page_token?: string | null;
  full_sync_time_min?: string | null;
  window_from?: string | null;
  window_to?: string | null;
  loaded_ranges?: CalendarDateRange[];
  last_full_sync_at?: string | null;
}

export interface CalendarRangeClaim extends CalendarDateRange {
  id: string;
  calendar_id: string;
  page_token: string | null;
}

export interface AccountClaim {
  account_id: string;
  provider_account_id: string;
  access_mode: "read_only" | "read_write";
  granted_scopes: string[];
  settings: CalendarSettings;
  consecutive_failures: number;
  member_time_zone: string;
  credentials: EncryptedCalendarCredential;
  calendars: CalendarClaim[];
  last_calendar_list_at?: string | null;
}

export interface OutboxClaim {
  id: string;
  calendar_id: string;
  provider_calendar_id: string;
  provider_event_id: string;
  access_role: string;
  time_zone: string | null;
  plan_id: string | null;
  series_id?: string | null;
  plan_date?: string | null;
  op: "insert" | "patch" | "delete";
  payload: Partial<Omit<CalendarSnapshot, "notes" | "location">> & {
    notes?: string | null;
    location?: string | null;
  };
  remote_etag?: string | null;
  send_updates: "none" | "all";
  attempts: number;
  created_at: string;
}

export interface CalendarRosterEntry {
  provider_calendar_id: string;
  summary: string;
  color_index: number;
  time_zone: string | null;
  access_role: string;
  is_primary: boolean;
  is_reference: boolean;
}

interface IngestPage {
  calendarId: string;
  events: CalendarEvent[];
  warningCount: number;
  pageToken: string | null;
  syncToken: string | null;
  timeMin: string | null;
  from: string;
  to: string;
}

interface OutboxResult {
  event?: CalendarEvent;
  errorCode?: string;
  retryAt?: string;
}

export interface CalendarChannel {
  channel_id: string;
  calendar_id: string | null;
  resource_id: string;
  registered_at: string;
  expires_at: string;
}

export type AccountStatus =
  | "active"
  | "error"
  | "delayed"
  | "needs_reauth"
  | "insufficient_scope"
  | "blocked_by_admin";

export interface CalendarStore {
  claim(): Promise<AccountClaim[]>;
  ingest(page: IngestPage): Promise<void>;
  ranges(accountId: string): Promise<CalendarRangeClaim[]>;
  ingestRange(
    requestId: string,
    events: CalendarEvent[],
    pageToken: string | null,
    warningCount: number,
  ): Promise<void>;
  resetRange(requestId: string): Promise<void>;
  resetCursor(calendarId: string): Promise<void>;
  updateCalendars(accountId: string, roster: CalendarRosterEntry[]): Promise<CalendarClaim[]>;
  calendarError(calendarId: string, errorCode: string): Promise<void>;
  series(calendarId: string): Promise<string[]>;
  channels(accountId: string): Promise<CalendarChannel[]>;
  setChannel(accountId: string, channel: Omit<CalendarChannel, "registered_at">): Promise<void>;
  claimOutbox(accountId: string): Promise<OutboxClaim | null>;
  preparePatch(op: OutboxClaim, event: CalendarEvent): Promise<OutboxClaim | null>;
  completeOutbox(opId: string, result?: OutboxResult): Promise<void>;
  finish(
    accountId: string,
    status: AccountStatus,
    errorCode?: string,
    retryAt?: string,
  ): Promise<void>;
}

interface CalendarRpcClient {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { code?: string } | null;
  }>;
}

export function calendarStore(client: CalendarRpcClient, workerId: string): CalendarStore {
  async function rpc<T>(action: string, values: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(`time_calendar_worker_${action}`, {
      p_worker_id: workerId,
      ...values,
    });
    if (error) throw new Error(`Calendar storage failed: ${action}`);
    return data as T;
  }

  return {
    claim: () => rpc<AccountClaim[]>("claim", { p_limit: 3 }),
    async ingest(page) {
      await rpc("ingest", {
        p_calendar_id: page.calendarId,
        p_events: page.events,
        p_next_page_token: page.pageToken,
        p_next_sync_token: page.syncToken,
        p_full_sync_time_min: page.timeMin,
        p_window_from: page.from,
        p_window_to: page.to,
        p_warning_count: page.warningCount,
      });
    },
    ranges: (accountId) => rpc<CalendarRangeClaim[]>("ranges", { p_account_id: accountId }),
    async ingestRange(requestId, events, pageToken, warningCount) {
      await rpc("ingest_range", {
        p_request_id: requestId,
        p_events: events,
        p_next_page_token: pageToken,
        p_warning_count: warningCount,
      });
    },
    async resetRange(requestId) {
      await rpc("reset_range", { p_request_id: requestId });
    },
    async resetCursor(calendarId) {
      await rpc("reset_cursor", { p_calendar_id: calendarId });
    },
    updateCalendars(accountId, roster) {
      return rpc<CalendarClaim[]>("update_calendars", {
        p_account_id: accountId,
        p_calendars: roster,
      });
    },
    async calendarError(calendarId, errorCode) {
      await rpc("calendar_error", { p_calendar_id: calendarId, p_error_code: errorCode });
    },
    series: (calendarId) => rpc("series", { p_calendar_id: calendarId }),
    channels: (accountId) => rpc("channels", { p_account_id: accountId }),
    async setChannel(accountId, channel) {
      await rpc("set_channel", {
        p_account_id: accountId,
        p_channel_id: channel.channel_id,
        p_calendar_id: channel.calendar_id,
        p_resource_id: channel.resource_id,
        p_expires_at: channel.expires_at,
      });
    },
    claimOutbox: (accountId) => rpc("claim_outbox", { p_account_id: accountId }),
    preparePatch: (op, event) => rpc("prepare_patch", { p_outbox_id: op.id, p_event: event }),
    async completeOutbox(opId, result) {
      await rpc("complete_outbox", {
        p_outbox_id: opId,
        p_event: result?.event ?? null,
        p_error_code: result?.errorCode ?? null,
        p_retry_at: result?.retryAt ?? null,
      });
    },
    async finish(accountId, status, errorCode, retryAt) {
      await rpc("finish", {
        p_account_id: accountId,
        p_status: status,
        p_error_code: errorCode ?? null,
        p_retry_at: retryAt ?? null,
      });
    },
  };
}
