--
-- PostgreSQL database dump
--


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

SET default_table_access_method = "heap";

--
-- Name: checkup_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."checkup_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "category" "public"."checkup_category" NOT NULL,
    "schedule" "jsonb" NOT NULL,
    "next_due_at" "date",
    "status" "public"."checkup_item_status" DEFAULT 'active'::"public"."checkup_item_status" NOT NULL,
    "why_text" "text",
    "why_links" "jsonb" DEFAULT '[]'::"jsonb",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reminder_days_before" integer[] DEFAULT ARRAY[7] NOT NULL,
    "planned_on" "date"
);


--
-- Name: med_regimens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."med_regimens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "custom_name" "text" NOT NULL,
    "status" "public"."medication_status" DEFAULT 'active'::"public"."medication_status" NOT NULL,
    "intake_unit" "public"."medication_unit" DEFAULT 'pill'::"public"."medication_unit" NOT NULL,
    "dose_definition" "jsonb",
    "intake_advice_type" "public"."med_intake_advice_type" DEFAULT 'none'::"public"."med_intake_advice_type",
    "intake_advice_text" "text",
    "schedule" "jsonb" NOT NULL,
    "duration" "jsonb" NOT NULL,
    "reminder_prefs" "jsonb",
    "inventory" "jsonb",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone
);


--
-- Name: time_drafts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_drafts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "agent_member_id" "uuid" NOT NULL,
    "sponsor_member_id" "uuid" NOT NULL,
    "grant_id" "uuid",
    "supersedes_draft_id" "uuid",
    "title" "text" NOT NULL,
    "rationale" "text",
    "status" "text" DEFAULT 'proposed'::"text" NOT NULL,
    "status_reason" "text",
    "attention" "text" DEFAULT 'normal'::"text" NOT NULL,
    "ops_total" integer NOT NULL,
    "ops_applied" integer DEFAULT 0 NOT NULL,
    "ops_skipped" integer DEFAULT 0 NOT NULL,
    "client_token" "text",
    "payload_hash" "bytea" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "statement_timestamp"() NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("statement_timestamp"() + '7 days'::interval) NOT NULL,
    "decided_at" timestamp with time zone,
    "decided_by_member_id" "uuid",
    "decision_note" "text",
    "apply_group_id" "uuid",
    "confirm_request_id" "uuid",
    "confirm_preview_hash" "text",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_drafts_attention_check" CHECK (("attention" = ANY (ARRAY['normal'::"text", 'attention'::"text"]))),
    CONSTRAINT "time_drafts_check" CHECK ((("agent_member_id" <> "sponsor_member_id") AND ("expires_at" > "created_at"))),
    CONSTRAINT "time_drafts_check1" CHECK ((("status" = ANY (ARRAY['confirmed'::"text", 'rejected'::"text", 'expired'::"text", 'withdrawn'::"text"])) = ("decided_at" IS NOT NULL))),
    CONSTRAINT "time_drafts_check2" CHECK ((("status" = 'confirmed'::"text") = (("apply_group_id" IS NOT NULL) AND ("confirm_request_id" IS NOT NULL) AND ("confirm_preview_hash" IS NOT NULL) AND ("decided_by_member_id" IS NOT NULL) AND (("ops_applied" + "ops_skipped") = "ops_total")))),
    CONSTRAINT "time_drafts_client_token_check" CHECK ((("char_length"("client_token") >= 1) AND ("char_length"("client_token") <= 64))),
    CONSTRAINT "time_drafts_decision_note_check" CHECK (("char_length"("decision_note") <= 1000)),
    CONSTRAINT "time_drafts_ops_applied_check" CHECK (("ops_applied" >= 0)),
    CONSTRAINT "time_drafts_ops_skipped_check" CHECK (("ops_skipped" >= 0)),
    CONSTRAINT "time_drafts_ops_total_check" CHECK ((("ops_total" >= 1) AND ("ops_total" <= 100))),
    CONSTRAINT "time_drafts_rationale_check" CHECK (("char_length"("rationale") <= 2000)),
    CONSTRAINT "time_drafts_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_drafts_status_check" CHECK (("status" = ANY (ARRAY['proposed'::"text", 'stale'::"text", 'confirmed'::"text", 'rejected'::"text", 'expired'::"text", 'withdrawn'::"text"]))),
    CONSTRAINT "time_drafts_status_reason_check" CHECK (("status_reason" = ANY (ARRAY['human_rejected'::"text", 'ttl'::"text", 'agent_withdrew'::"text", 'superseded'::"text", 'scope_revoked'::"text"]))),
    CONSTRAINT "time_drafts_title_check" CHECK ((("title" ~ '[^[:space:]]'::"text") AND ("char_length"("title") <= 120)))
);


--
-- Name: time_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_plans" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "task_id" "uuid",
    "kind" "text" NOT NULL,
    "title" "text",
    "plan_date" "date" NOT NULL,
    "time_zone" "text" NOT NULL,
    "time_mode" "text" NOT NULL,
    "starts_at" timestamp with time zone,
    "duration_minutes" integer,
    "estimate_minutes" integer,
    "priority_override" smallint,
    "location" "text",
    "notes" "text",
    "completed_at" timestamp with time zone,
    "canceled_at" timestamp with time zone,
    "closed_by_event_id" "uuid",
    "source" "text" DEFAULT 'native'::"text" NOT NULL,
    "is_read_only" boolean DEFAULT false NOT NULL,
    "visibility" "text" DEFAULT 'full'::"text" NOT NULL,
    "span_days" smallint DEFAULT 1 NOT NULL,
    "sort_order" numeric NOT NULL,
    "deleted_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "series_id" "uuid",
    "occurrence_date" "date",
    "is_exception" boolean DEFAULT false NOT NULL,
    "hidden_by_series" boolean DEFAULT false NOT NULL,
    "reminder_schedule_changed_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "time_plans_calendar_duration" CHECK ((("duration_minutes" >= 1) AND ("duration_minutes" <=
CASE "source"
    WHEN 'calendar'::"text" THEN 527040
    ELSE 1440
END))),
    CONSTRAINT "time_plans_calendar_privacy" CHECK ((("visibility" = ANY (ARRAY['full'::"text", 'busy'::"text", 'private'::"text"])) AND (("source" = 'calendar'::"text") OR (("visibility" = 'full'::"text") AND (NOT "is_read_only"))))),
    CONSTRAINT "time_plans_calendar_source" CHECK ((("source" = ANY (ARRAY['native'::"text", 'calendar'::"text"])) AND (("source" = 'native'::"text") OR (("kind" = 'meeting'::"text") AND ("task_id" IS NULL) AND ("series_id" IS NULL))))),
    CONSTRAINT "time_plans_calendar_span" CHECK (((("span_days" >= 1) AND ("span_days" <= 366)) AND (("time_mode" = 'all_day'::"text") OR ("span_days" = 1)))),
    CONSTRAINT "time_plans_check1" CHECK (
CASE "time_mode"
    WHEN 'timed'::"text" THEN (("starts_at" IS NOT NULL) AND ("duration_minutes" IS NOT NULL))
    ELSE (("starts_at" IS NULL) AND ("duration_minutes" IS NULL))
END),
    CONSTRAINT "time_plans_check2" CHECK ((("time_mode" = 'date_only'::"text") OR ("estimate_minutes" IS NULL))),
    CONSTRAINT "time_plans_check3" CHECK ((("completed_at" IS NULL) OR ("canceled_at" IS NULL))),
    CONSTRAINT "time_plans_check4" CHECK ((("closed_by_event_id" IS NULL) OR (("completed_at" IS NOT NULL) OR ("canceled_at" IS NOT NULL)))),
    CONSTRAINT "time_plans_estimate_minutes_check" CHECK ((("estimate_minutes" >= 1) AND ("estimate_minutes" <= 14400))),
    CONSTRAINT "time_plans_kind_binding" CHECK (
CASE "kind"
    WHEN 'task'::"text" THEN (("task_id" IS NOT NULL) OR (("series_id" IS NOT NULL) AND ("title" IS NOT NULL)))
    ELSE (("task_id" IS NULL) AND ("title" IS NOT NULL))
END),
    CONSTRAINT "time_plans_kind_check" CHECK (("kind" = ANY (ARRAY['task'::"text", 'meeting'::"text"]))),
    CONSTRAINT "time_plans_location_check" CHECK (("char_length"("location") <= 2000)),
    CONSTRAINT "time_plans_notes_check" CHECK (("char_length"("notes") <= 10000)),
    CONSTRAINT "time_plans_occurrence_date_check" CHECK ("isfinite"("occurrence_date")),
    CONSTRAINT "time_plans_plan_date_check" CHECK ("isfinite"("plan_date")),
    CONSTRAINT "time_plans_priority_override_check" CHECK ((("priority_override" >= 1) AND ("priority_override" <= 4))),
    CONSTRAINT "time_plans_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_plans_series_binding" CHECK (((("series_id" IS NULL) = ("occurrence_date" IS NULL)) AND (("series_id" IS NOT NULL) OR ((NOT "is_exception") AND (NOT "hidden_by_series"))))),
    CONSTRAINT "time_plans_starts_at_check" CHECK ("isfinite"("starts_at")),
    CONSTRAINT "time_plans_time_mode_check" CHECK (("time_mode" = ANY (ARRAY['timed'::"text", 'date_only'::"text", 'all_day'::"text"]))),
    CONSTRAINT "time_plans_title_check" CHECK ((("title" ~ '[^[:space:]]'::"text") AND ("char_length"("title") <= 500)))
);


--
-- Name: time_recurrence_series; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_recurrence_series" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "title" "text" NOT NULL,
    "project_id" "uuid",
    "direction_id" "uuid",
    "time_mode" "text" NOT NULL,
    "start_time" time without time zone,
    "duration_minutes" integer,
    "estimate_minutes" integer,
    "task_priority" smallint DEFAULT 0 NOT NULL,
    "priority_override" smallint,
    "location" "text",
    "notes" "text",
    "task_defaults" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "preset" "text" NOT NULL,
    "frequency" "text" NOT NULL,
    "interval" integer NOT NULL,
    "weekdays" smallint[] NOT NULL,
    "monthly_pattern" "text",
    "month_ordinal" smallint,
    "end_kind" "text" NOT NULL,
    "end_date" "date",
    "end_count" integer,
    "anchor_date" "date" NOT NULL,
    "time_zone" "text" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "materialized_through" "date",
    "split_from_series_id" "uuid",
    "deleted_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "updated_by" "uuid" NOT NULL,
    CONSTRAINT "time_recurrence_series_anchor_date_check" CHECK ("isfinite"("anchor_date")),
    CONSTRAINT "time_recurrence_series_check" CHECK ((("direction_id" IS NULL) OR ("project_id" IS NOT NULL))),
    CONSTRAINT "time_recurrence_series_check1" CHECK ((("kind" = 'task'::"text") OR (("project_id" IS NULL) AND ("direction_id" IS NULL) AND ("task_priority" = 0) AND ("task_defaults" = '{}'::"jsonb")))),
    CONSTRAINT "time_recurrence_series_check2" CHECK (
CASE "time_mode"
    WHEN 'timed'::"text" THEN (("start_time" < '24:00:00'::time without time zone) AND ("start_time" IS NOT NULL) AND ("duration_minutes" IS NOT NULL))
    ELSE (("start_time" IS NULL) AND ("duration_minutes" IS NULL))
END),
    CONSTRAINT "time_recurrence_series_check3" CHECK ((("time_mode" = 'date_only'::"text") OR ("estimate_minutes" IS NULL))),
    CONSTRAINT "time_recurrence_series_check4" CHECK (((("end_kind" = 'on'::"text") = ("end_date" IS NOT NULL)) AND (("end_kind" = 'after'::"text") = ("end_count" IS NOT NULL)))),
    CONSTRAINT "time_recurrence_series_check5" CHECK (
CASE
    WHEN ("frequency" = 'week'::"text") THEN ("cardinality"("weekdays") > 0)
    WHEN ("monthly_pattern" = 'weekday_ordinal'::"text") THEN ("cardinality"("weekdays") = 1)
    ELSE ("cardinality"("weekdays") = 0)
END),
    CONSTRAINT "time_recurrence_series_check6" CHECK ((("frequency" = 'month'::"text") = ("monthly_pattern" IS NOT NULL))),
    CONSTRAINT "time_recurrence_series_check7" CHECK ((("month_ordinal" IS NOT NULL) = (NOT ("monthly_pattern" IS DISTINCT FROM 'weekday_ordinal'::"text")))),
    CONSTRAINT "time_recurrence_series_duration_minutes_check" CHECK ((("duration_minutes" >= 1) AND ("duration_minutes" <= 1440))),
    CONSTRAINT "time_recurrence_series_end_count_check" CHECK ((("end_count" >= 1) AND ("end_count" <= 1000000))),
    CONSTRAINT "time_recurrence_series_end_date_check" CHECK ("isfinite"("end_date")),
    CONSTRAINT "time_recurrence_series_end_kind_check" CHECK (("end_kind" = ANY (ARRAY['never'::"text", 'on'::"text", 'after'::"text"]))),
    CONSTRAINT "time_recurrence_series_estimate_minutes_check" CHECK ((("estimate_minutes" >= 1) AND ("estimate_minutes" <= 14400))),
    CONSTRAINT "time_recurrence_series_frequency_check" CHECK (("frequency" = ANY (ARRAY['day'::"text", 'week'::"text", 'month'::"text", 'year'::"text"]))),
    CONSTRAINT "time_recurrence_series_interval_check" CHECK ((("interval" >= 1) AND ("interval" <= 99))),
    CONSTRAINT "time_recurrence_series_kind_check" CHECK (("kind" = ANY (ARRAY['task'::"text", 'meeting'::"text"]))),
    CONSTRAINT "time_recurrence_series_location_check" CHECK (("char_length"("location") <= 2000)),
    CONSTRAINT "time_recurrence_series_month_ordinal_check" CHECK ((("month_ordinal" >= 1) AND ("month_ordinal" <= 5))),
    CONSTRAINT "time_recurrence_series_monthly_pattern_check" CHECK (("monthly_pattern" = ANY (ARRAY['day_of_month'::"text", 'weekday_ordinal'::"text"]))),
    CONSTRAINT "time_recurrence_series_notes_check" CHECK (("char_length"("notes") <= 10000)),
    CONSTRAINT "time_recurrence_series_preset_check" CHECK (("preset" = ANY (ARRAY['daily'::"text", 'weekdays'::"text", 'weekly'::"text", 'monthly'::"text", 'yearly'::"text", 'custom'::"text"]))),
    CONSTRAINT "time_recurrence_series_priority_override_check" CHECK ((("priority_override" >= 1) AND ("priority_override" <= 4))),
    CONSTRAINT "time_recurrence_series_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_recurrence_series_task_defaults_check" CHECK (("jsonb_typeof"("task_defaults") = 'object'::"text")),
    CONSTRAINT "time_recurrence_series_task_priority_check" CHECK ((("task_priority" >= 0) AND ("task_priority" <= 4))),
    CONSTRAINT "time_recurrence_series_time_mode_check" CHECK (("time_mode" = ANY (ARRAY['timed'::"text", 'date_only'::"text", 'all_day'::"text"]))),
    CONSTRAINT "time_recurrence_series_title_check" CHECK ((("title" ~ '[^[:space:]]'::"text") AND ("char_length"("title") <= 500))),
    CONSTRAINT "time_recurrence_series_weekdays_check" CHECK (("weekdays" <@ '{1,2,3,4,5,6,7}'::smallint[]))
);


--
-- Name: time_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_tasks" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "project_id" "uuid",
    "direction_id" "uuid",
    "sort_order" numeric DEFAULT 0 NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_by" "uuid",
    "updated_by" "uuid",
    "number" integer NOT NULL,
    "state_id" "uuid" NOT NULL,
    "milestone_id" "uuid",
    "cycle_id" "uuid",
    "creator_member_id" "uuid",
    "origin_draft_id" "uuid",
    "started_at" timestamp with time zone,
    "canceled_at" timestamp with time zone,
    "description" "text",
    "priority" smallint DEFAULT 0 NOT NULL,
    "estimate" integer,
    "due_date" "date",
    "assignee_member_id" "uuid",
    "delegate_member_id" "uuid",
    "parent_task_id" "uuid",
    "archived_at" timestamp with time zone,
    "color_index" smallint,
    "is_unplanned" boolean DEFAULT false NOT NULL,
    "unplanned_on" "date",
    "source_series_id" "uuid",
    CONSTRAINT "time_tasks_color_index_check" CHECK ((("color_index" >= 0) AND ("color_index" <= 4))),
    CONSTRAINT "time_tasks_description_check" CHECK (("char_length"("description") <= 65536)),
    CONSTRAINT "time_tasks_direction_requires_project" CHECK ((("direction_id" IS NULL) OR ("project_id" IS NOT NULL))),
    CONSTRAINT "time_tasks_due_date_check" CHECK ("isfinite"("due_date")),
    CONSTRAINT "time_tasks_estimate_check" CHECK (("estimate" > 0)),
    CONSTRAINT "time_tasks_finite_order" CHECK (("sort_order" <> ALL (ARRAY['NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric]))),
    CONSTRAINT "time_tasks_number_valid" CHECK (("number" > 0)),
    CONSTRAINT "time_tasks_parent_not_self" CHECK (("parent_task_id" IS DISTINCT FROM "id")),
    CONSTRAINT "time_tasks_priority_check" CHECK ((("priority" >= 0) AND ("priority" <= 4))),
    CONSTRAINT "time_tasks_revision_valid" CHECK (("revision" > 0)),
    CONSTRAINT "time_tasks_terminal_timestamps" CHECK ((("completed_at" IS NULL) OR ("canceled_at" IS NULL))),
    CONSTRAINT "time_tasks_title_valid" CHECK ((("title" ~ '[^[:space:]]'::"text") AND ("char_length"("title") <= 500)))
);


--
-- Name: time_calendar_calendars; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_calendars" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "provider_calendar_id" "text" NOT NULL,
    "summary" "text" NOT NULL,
    "color_index" smallint DEFAULT 0 NOT NULL,
    "time_zone" "text",
    "access_role" "text" NOT NULL,
    "is_primary" boolean DEFAULT false NOT NULL,
    "is_reference" boolean DEFAULT false NOT NULL,
    "read_enabled" boolean DEFAULT false NOT NULL,
    "is_destination" boolean DEFAULT false NOT NULL,
    "team_id" "uuid" NOT NULL,
    "share_mode" "text" DEFAULT 'private'::"text" NOT NULL,
    "remind_for_imported" boolean DEFAULT true NOT NULL,
    "visible_in_view" boolean DEFAULT true NOT NULL,
    "sync_token" "text",
    "page_token" "text",
    "full_sync_time_min" timestamp with time zone,
    "window_from" "date",
    "window_to" "date",
    "last_full_sync_at" timestamp with time zone,
    "last_incremental_at" timestamp with time zone,
    "state" "text" DEFAULT 'active'::"text" NOT NULL,
    CONSTRAINT "time_calendar_calendars_access_role_check" CHECK (("access_role" = ANY (ARRAY['owner'::"text", 'writer'::"text", 'reader'::"text", 'free_busy_reader'::"text"]))),
    CONSTRAINT "time_calendar_calendars_check" CHECK (((NOT "is_destination") OR ("read_enabled" AND ("access_role" = ANY (ARRAY['owner'::"text", 'writer'::"text"])) AND ("state" = 'active'::"text")))),
    CONSTRAINT "time_calendar_calendars_check1" CHECK (("window_from" <= "window_to")),
    CONSTRAINT "time_calendar_calendars_color_index_check" CHECK ((("color_index" >= 0) AND ("color_index" <= 4))),
    CONSTRAINT "time_calendar_calendars_provider_calendar_id_check" CHECK ((("char_length"("provider_calendar_id") >= 1) AND ("char_length"("provider_calendar_id") <= 1024))),
    CONSTRAINT "time_calendar_calendars_share_mode_check" CHECK (("share_mode" = ANY (ARRAY['private'::"text", 'busy'::"text", 'details'::"text"]))),
    CONSTRAINT "time_calendar_calendars_state_check" CHECK (("state" = ANY (ARRAY['active'::"text", 'unavailable'::"text", 'removed'::"text"]))),
    CONSTRAINT "time_calendar_calendars_summary_check" CHECK ((("char_length"("summary") >= 1) AND ("char_length"("summary") <= 500)))
);


--
-- Name: time_calendar_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "provider" "text" DEFAULT 'google'::"text" NOT NULL,
    "provider_account_id" "text" NOT NULL,
    "label" "text" NOT NULL,
    "access_mode" "text" NOT NULL,
    "granted_scopes" "text"[] NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "status_detail" "text",
    "connected_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "paused_at" timestamp with time zone,
    "last_attempt_at" timestamp with time zone,
    "last_success_at" timestamp with time zone,
    "consecutive_failures" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "calendar_list_sync_token" "text",
    "last_calendar_list_at" timestamp with time zone,
    "worker_id" "uuid",
    "lease_expires_at" timestamp with time zone,
    "settings" "jsonb" DEFAULT '{"agent_read": "busy", "backfill_days": 30, "export_default": "meetings", "import_declined": false, "export_title_mode": "generic", "export_horizon_days": 90}'::"jsonb" NOT NULL,
    CONSTRAINT "time_calendar_accounts_access_mode_check" CHECK (("access_mode" = ANY (ARRAY['read_only'::"text", 'read_write'::"text"]))),
    CONSTRAINT "time_calendar_accounts_check" CHECK ((("worker_id" IS NULL) = ("lease_expires_at" IS NULL))),
    CONSTRAINT "time_calendar_accounts_consecutive_failures_check" CHECK (("consecutive_failures" >= 0)),
    CONSTRAINT "time_calendar_accounts_label_check" CHECK ((("char_length"("label") >= 1) AND ("char_length"("label") <= 500))),
    CONSTRAINT "time_calendar_accounts_provider_account_id_check" CHECK ((("char_length"("provider_account_id") >= 1) AND ("char_length"("provider_account_id") <= 255))),
    CONSTRAINT "time_calendar_accounts_provider_check" CHECK (("provider" = 'google'::"text")),
    CONSTRAINT "time_calendar_accounts_settings_check" CHECK (("jsonb_typeof"("settings") = 'object'::"text")),
    CONSTRAINT "time_calendar_accounts_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'delayed'::"text", 'error'::"text", 'needs_reauth'::"text", 'insufficient_scope'::"text", 'blocked_by_admin'::"text", 'suspended'::"text", 'paused'::"text", 'disconnected'::"text"]))),
    CONSTRAINT "time_calendar_accounts_status_detail_check" CHECK (("status_detail" ~ '^[a-zA-Z0-9_]{1,80}$'::"text"))
);


--
-- Name: time_calendar_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "plan_id" "uuid",
    "calendar_id" "uuid" NOT NULL,
    "provider_event_id" "text" NOT NULL,
    "recurring_event_id" "text",
    "original_start" "text",
    "origin" "text" NOT NULL,
    "state" "text" NOT NULL,
    "can_write" boolean NOT NULL,
    "baseline" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "remote_etag" "text",
    "local_revision" integer,
    "conflict" "jsonb",
    "last_pulled_at" timestamp with time zone,
    "last_pushed_at" timestamp with time zone,
    "error_code" "text",
    "detached_at" timestamp with time zone,
    "detached_reason" "text",
    CONSTRAINT "time_calendar_links_baseline_check" CHECK ((("jsonb_typeof"("baseline") = 'object'::"text") AND (("baseline" - ARRAY['title'::"text", 'start'::"text", 'end'::"text", 'all_day'::"text", 'time_zone'::"text", 'notes'::"text", 'location'::"text"]) = '{}'::"jsonb"))),
    CONSTRAINT "time_calendar_links_check" CHECK ((("state" = 'conflict'::"text") = ("conflict" IS NOT NULL))),
    CONSTRAINT "time_calendar_links_check1" CHECK ((("state" = 'detached'::"text") = ("detached_at" IS NOT NULL))),
    CONSTRAINT "time_calendar_links_check2" CHECK ((("state" <> 'detached'::"text") OR ("plan_id" IS NULL))),
    CONSTRAINT "time_calendar_links_detached_reason_check" CHECK (("detached_reason" = ANY (ARRAY['only_in_orbit'::"text", 'purged'::"text", 'calendar_removed'::"text", 'disconnected'::"text", 'canceled'::"text"]))),
    CONSTRAINT "time_calendar_links_error_code_check" CHECK (("error_code" ~ '^[a-zA-Z0-9_]{1,80}$'::"text")),
    CONSTRAINT "time_calendar_links_origin_check" CHECK (("origin" = ANY (ARRAY['orbit'::"text", 'google'::"text"]))),
    CONSTRAINT "time_calendar_links_state_check" CHECK (("state" = ANY (ARRAY['pending_export'::"text", 'synced'::"text", 'pending_push'::"text", 'conflict'::"text", 'remote_deleted'::"text", 'read_only'::"text", 'paused'::"text", 'error'::"text", 'detached'::"text"])))
);


--
-- Name: time_calendar_range_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_range_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "calendar_id" "uuid" NOT NULL,
    "days" "daterange" NOT NULL,
    "member_time_zone" "text" NOT NULL,
    "requested_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "completed_at" timestamp with time zone,
    "page_token" "text",
    CONSTRAINT "time_calendar_range_requests_check" CHECK ((("completed_at" IS NULL) OR ("page_token" IS NULL))),
    CONSTRAINT "time_calendar_range_requests_days_check" CHECK (((NOT "isempty"("days")) AND "isfinite"("lower"("days")) AND "isfinite"("upper"("days")) AND (NOT "lower_inf"("days")) AND (NOT "upper_inf"("days")))),
    CONSTRAINT "time_calendar_range_requests_page_token_check" CHECK ((("char_length"("page_token") >= 1) AND ("char_length"("page_token") <= 8192)))
);


--
-- Name: time_calendar_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "calendar_id" "uuid" NOT NULL,
    "provider_event_id" "text" NOT NULL,
    "recurring_event_id" "text",
    "original_start" "text",
    "ical_uid" "text",
    "etag" "text",
    "remote_updated_at" timestamp with time zone,
    "status" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "snapshot" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "can_write" boolean DEFAULT false NOT NULL,
    CONSTRAINT "time_calendar_events_kind_check" CHECK (("kind" = ANY (ARRAY['single'::"text", 'master'::"text", 'instance'::"text", 'exception'::"text"]))),
    CONSTRAINT "time_calendar_events_payload_check" CHECK ((("jsonb_typeof"("payload") = 'object'::"text") AND (("payload" - ARRAY['description_has_markup'::"text", 'recurrence'::"text", 'event_type'::"text", 'transparency'::"text", 'visibility'::"text", 'html_link'::"text", 'conference_url'::"text", 'has_guests'::"text", 'guest_count'::"text", 'self_response'::"text", 'organizer_is_self'::"text", 'guests_can_modify'::"text", 'orbit_plan_id'::"text"]) = '{}'::"jsonb"))),
    CONSTRAINT "time_calendar_events_provider_event_id_check" CHECK ((("char_length"("provider_event_id") >= 1) AND ("char_length"("provider_event_id") <= 1024))),
    CONSTRAINT "time_calendar_events_snapshot_check" CHECK ((("jsonb_typeof"("snapshot") = 'object'::"text") AND (("snapshot" - ARRAY['title'::"text", 'start'::"text", 'end'::"text", 'all_day'::"text", 'time_zone'::"text", 'notes'::"text", 'location'::"text"]) = '{}'::"jsonb"))),
    CONSTRAINT "time_calendar_events_status_check" CHECK (("status" = ANY (ARRAY['confirmed'::"text", 'tentative'::"text", 'cancelled'::"text"])))
);


--
-- Name: time_weekly_goals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_weekly_goals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "project_id" "uuid" NOT NULL,
    "week_start" "date" NOT NULL,
    "title" "text" NOT NULL,
    "completed_at" timestamp with time zone,
    "workspace_id" "uuid" NOT NULL,
    "sort_order" numeric DEFAULT 0 NOT NULL,
    "deleted_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "success_criterion" "text",
    "outcome_note" "text",
    "period_closed_at" timestamp with time zone,
    "period_review" "jsonb",
    "continued_from_goal_id" "uuid",
    CONSTRAINT "time_catalog_weekly_goals_title_check" CHECK (("title" ~ '[^[:space:]]'::"text")),
    CONSTRAINT "time_catalog_weekly_goals_week_check" CHECK (("isfinite"("week_start") AND (EXTRACT(isodow FROM "week_start") = (1)::numeric))),
    CONSTRAINT "time_goal_period_review_shape" CHECK (((("period_closed_at" IS NULL) AND ("period_review" IS NULL)) OR (("period_closed_at" IS NOT NULL) AND (NOT ("jsonb_typeof"("period_review") IS DISTINCT FROM 'object'::"text")) AND ("period_review" ?& ARRAY['captured_at'::"text", 'task_ids'::"text", 'completed_task_ids'::"text", 'work_seconds'::"text", 'task_team_ids'::"text"]) AND ("jsonb_typeof"(("period_review" -> 'captured_at'::"text")) = 'string'::"text") AND ("jsonb_typeof"(("period_review" -> 'task_ids'::"text")) = 'array'::"text") AND ("jsonb_typeof"(("period_review" -> 'completed_task_ids'::"text")) = 'array'::"text") AND ("jsonb_typeof"(("period_review" -> 'work_seconds'::"text")) = 'number'::"text") AND ("jsonb_typeof"(("period_review" -> 'task_team_ids'::"text")) = 'object'::"text")))),
    CONSTRAINT "time_weekly_goals_revision_catalog" CHECK (("revision" > 0))
);


--
-- Name: time_work_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_work_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "task_id" "uuid",
    "plan_id" "uuid",
    "plan_snapshot" "jsonb",
    "title" "text",
    "note" "text",
    "source" "text" NOT NULL,
    "parallel_group_id" "uuid",
    "is_unplanned" boolean NOT NULL,
    "started_at" timestamp with time zone NOT NULL,
    "finished_at" timestamp with time zone,
    "origin_draft_id" "uuid",
    "deleted_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    CONSTRAINT "time_work_sessions_check" CHECK (("isfinite"("finished_at") AND ("finished_at" >= "started_at"))),
    CONSTRAINT "time_work_sessions_check1" CHECK ((("source" = 'timer'::"text") OR ("finished_at" IS NOT NULL))),
    CONSTRAINT "time_work_sessions_check2" CHECK ((("source" <> 'timer'::"text") OR ("parallel_group_id" IS NOT NULL))),
    CONSTRAINT "time_work_sessions_check3" CHECK ((("deleted_at" IS NULL) OR ("finished_at" IS NOT NULL))),
    CONSTRAINT "time_work_sessions_check4" CHECK ((("plan_id" IS NULL) OR ("plan_snapshot" IS NOT NULL))),
    CONSTRAINT "time_work_sessions_note_check" CHECK (("char_length"("note") <= 1000)),
    CONSTRAINT "time_work_sessions_plan_snapshot_check" CHECK (("jsonb_typeof"("plan_snapshot") = 'object'::"text")),
    CONSTRAINT "time_work_sessions_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_work_sessions_source_check" CHECK (("source" = ANY (ARRAY['timer'::"text", 'manual'::"text", 'from_plan'::"text"]))),
    CONSTRAINT "time_work_sessions_started_at_check" CHECK ("isfinite"("started_at")),
    CONSTRAINT "time_work_sessions_title_check" CHECK (("char_length"("title") <= 500))
);


--
-- Name: time_draft_ops; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_draft_ops" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "draft_id" "uuid" NOT NULL,
    "seq" integer NOT NULL,
    "op_key" "text" NOT NULL,
    "op_type" "text" NOT NULL,
    "team_id" "uuid",
    "target_id" "uuid",
    "target_ref" "text",
    "args" "jsonb" NOT NULL,
    "expected_revision" integer,
    "base_snapshot" "jsonb" NOT NULL,
    "depends_on" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "error_code" "text",
    "result" "jsonb",
    "applied_at" timestamp with time zone,
    "activity_id" "uuid",
    CONSTRAINT "time_draft_ops_args_check" CHECK ((("jsonb_typeof"("args") = 'object'::"text") AND ("octet_length"(("args")::"text") <= 32768))),
    CONSTRAINT "time_draft_ops_base_snapshot_check" CHECK (("jsonb_typeof"("base_snapshot") = 'object'::"text")),
    CONSTRAINT "time_draft_ops_check" CHECK ((("target_id" IS NULL) OR ("target_ref" IS NULL))),
    CONSTRAINT "time_draft_ops_check1" CHECK ((("status" = 'applied'::"text") = (("applied_at" IS NOT NULL) AND ("result" IS NOT NULL)))),
    CONSTRAINT "time_draft_ops_expected_revision_check" CHECK (("expected_revision" > 0)),
    CONSTRAINT "time_draft_ops_op_key_check" CHECK (("op_key" ~ '^[A-Za-z][A-Za-z0-9_-]{0,31}$'::"text")),
    CONSTRAINT "time_draft_ops_result_check" CHECK (("jsonb_typeof"("result") = 'object'::"text")),
    CONSTRAINT "time_draft_ops_seq_check" CHECK ((("seq" >= 1) AND ("seq" <= 100))),
    CONSTRAINT "time_draft_ops_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'applied'::"text", 'skipped'::"text", 'stale'::"text", 'invalid'::"text"])))
);


--
-- Name: time_activity; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_activity" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "seq" bigint NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid",
    "occurred_at" timestamp with time zone DEFAULT "statement_timestamp"() NOT NULL,
    "entity_type" "text" NOT NULL,
    "entity_id" "uuid" NOT NULL,
    "event_type" "text" NOT NULL,
    "actor_kind" "text" NOT NULL,
    "actor_member_id" "uuid",
    "confirmed_by_member_id" "uuid",
    "system_reason" "text",
    "via" "text" NOT NULL,
    "draft_id" "uuid",
    "agent_session_id" "uuid",
    "group_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "group_kind" "text" DEFAULT 'single'::"text" NOT NULL,
    "changes" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "context" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "revision_after" integer,
    "quiet" boolean DEFAULT false NOT NULL,
    "is_undo" boolean DEFAULT false NOT NULL,
    "undo_of_id" "uuid",
    "redacted_at" timestamp with time zone,
    CONSTRAINT "time_activity_actor_kind_check" CHECK (("actor_kind" = ANY (ARRAY['human'::"text", 'agent'::"text", 'system'::"text"]))),
    CONSTRAINT "time_activity_changes_check" CHECK (("jsonb_typeof"("changes") = 'array'::"text")),
    CONSTRAINT "time_activity_check" CHECK ((("is_undo" = ("undo_of_id" IS NOT NULL)) AND ("is_undo" = ("group_kind" = 'undo'::"text")))),
    CONSTRAINT "time_activity_check1" CHECK (
CASE "actor_kind"
    WHEN 'human'::"text" THEN (("actor_member_id" IS NOT NULL) AND ("confirmed_by_member_id" IS NULL) AND ("draft_id" IS NULL) AND ("agent_session_id" IS NULL) AND ("system_reason" IS NULL) AND ("via" = 'web'::"text"))
    WHEN 'agent'::"text" THEN (("actor_member_id" IS NOT NULL) AND ("confirmed_by_member_id" IS NOT NULL) AND ("draft_id" IS NOT NULL) AND ("system_reason" IS NULL) AND ("via" = ANY (ARRAY['web'::"text", 'mcp'::"text"])))
    WHEN 'system'::"text" THEN (("actor_member_id" IS NULL) AND ("confirmed_by_member_id" IS NULL) AND ("draft_id" IS NULL) AND ("agent_session_id" IS NULL) AND ("system_reason" IS NOT NULL) AND ("via" = ANY (ARRAY['system'::"text", 'calendar_sync'::"text", 'migration'::"text", 'allowlist_sync'::"text", 'db'::"text"])))
    ELSE NULL::boolean
END),
    CONSTRAINT "time_activity_check2" CHECK ((("event_type" <> 'system.migrated'::"text") OR (("team_id" IS NOT NULL) AND ("team_id" = "entity_id") AND ("entity_type" = 'team'::"text") AND ("actor_kind" = 'system'::"text") AND ("via" = 'migration'::"text") AND ("system_reason" = 'migration'::"text") AND ("group_kind" = 'system_run'::"text") AND ("context" = '{}'::"jsonb") AND ("changes" = '[]'::"jsonb")))),
    CONSTRAINT "time_activity_context_check" CHECK (("jsonb_typeof"("context") = 'object'::"text")),
    CONSTRAINT "time_activity_group_kind_check" CHECK (("group_kind" = ANY (ARRAY['single'::"text", 'bulk'::"text", 'cascade'::"text", 'draft_apply'::"text", 'system_run'::"text", 'undo'::"text"]))),
    CONSTRAINT "time_activity_revision_after_check" CHECK (("revision_after" > 0)),
    CONSTRAINT "time_activity_system_reason_check" CHECK (("btrim"("system_reason") <> ''::"text")),
    CONSTRAINT "time_activity_via_check" CHECK (("via" = ANY (ARRAY['web'::"text", 'mcp'::"text", 'system'::"text", 'calendar_sync'::"text", 'migration'::"text", 'allowlist_sync'::"text", 'db'::"text"])))
);


--
-- Name: time_labels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_labels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid",
    "parent_label_id" "uuid",
    "name" "text" NOT NULL,
    "color" "text" NOT NULL,
    "is_group" boolean DEFAULT false NOT NULL,
    "archived_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    CONSTRAINT "time_labels_check" CHECK (((NOT "is_group") OR ("parent_label_id" IS NULL))),
    CONSTRAINT "time_labels_color_check" CHECK (("color" ~ '^#[0-9A-Fa-f]{6}$'::"text")),
    CONSTRAINT "time_labels_name_check" CHECK ((("name" ~ '[^[:space:]]'::"text") AND ("char_length"("name") <= 200))),
    CONSTRAINT "time_labels_revision_check" CHECK (("revision" > 0))
);


--
-- Name: time_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "recipient_member_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "category" "text" NOT NULL,
    "entity_type" "text" NOT NULL,
    "entity_id" "uuid" NOT NULL,
    "payload" "jsonb" NOT NULL,
    "count" integer DEFAULT 1 NOT NULL,
    "dedupe_key" "text" NOT NULL,
    "priority" "text" NOT NULL,
    "class" "text" NOT NULL,
    "expires_at" timestamp with time zone,
    "resolved_at" timestamp with time zone,
    "read_at" timestamp with time zone,
    "snoozed_until" timestamp with time zone,
    "deleted_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "time_notifications_check" CHECK ((("class" <> 'transient'::"text") OR ("expires_at" IS NOT NULL))),
    CONSTRAINT "time_notifications_count_check" CHECK (("count" > 0)),
    CONSTRAINT "time_notifications_dedupe_key_check" CHECK (("dedupe_key" <> ''::"text")),
    CONSTRAINT "time_notifications_payload_check" CHECK (("jsonb_typeof"("payload") = 'object'::"text"))
);


--
-- Name: time_agent_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_agent_grants" (
    "grant_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "agent_member_id" "uuid" NOT NULL,
    "sponsor_member_id" "uuid" NOT NULL,
    "scopes" "text"[] NOT NULL,
    "registered_by_member_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "revoked_at" timestamp with time zone,
    "revoked_by_member_id" "uuid",
    "revoke_reason" "text",
    "consented_team_id" "uuid"
);


--
-- Name: time_planner_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_planner_preferences" (
    "member_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "goal_minutes" integer DEFAULT 240 NOT NULL,
    "work_weekdays" smallint[] DEFAULT '{1,2,3,4,5}'::smallint[] NOT NULL,
    "planner_sort" "text" DEFAULT 'manual'::"text" NOT NULL,
    "planner_agenda" "text" DEFAULT 'week_grid'::"text" NOT NULL,
    "default_slot_minutes" integer DEFAULT 30 NOT NULL,
    "goals_grouping" "text" DEFAULT 'project'::"text" NOT NULL,
    "today_goals_collapsed" boolean DEFAULT false NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid" NOT NULL,
    "updated_by" "uuid" NOT NULL,
    "reminders_enabled" boolean DEFAULT true NOT NULL,
    "reminder_offsets_minutes" smallint[] DEFAULT '{30,10}'::smallint[] NOT NULL,
    "reminders_updated_at" timestamp with time zone DEFAULT '-infinity'::timestamp with time zone NOT NULL,
    "morning_digest_enabled" boolean DEFAULT false NOT NULL,
    "morning_digest_time" time without time zone DEFAULT '08:00:00'::time without time zone NOT NULL,
    CONSTRAINT "time_planner_preferences_default_slot_minutes_check" CHECK ((("default_slot_minutes" >= 1) AND ("default_slot_minutes" <= 1440))),
    CONSTRAINT "time_planner_preferences_goal_minutes_check" CHECK ((("goal_minutes" >= 60) AND ("goal_minutes" <= 960))),
    CONSTRAINT "time_planner_preferences_goals_grouping_check" CHECK (("goals_grouping" = ANY (ARRAY['project'::"text", 'manual'::"text"]))),
    CONSTRAINT "time_planner_preferences_morning_digest_time_check" CHECK (("morning_digest_time" < '24:00:00'::time without time zone)),
    CONSTRAINT "time_planner_preferences_planner_agenda_check" CHECK (("planner_agenda" = ANY (ARRAY['week_grid'::"text", 'by_day'::"text"]))),
    CONSTRAINT "time_planner_preferences_planner_sort_check" CHECK (("planner_sort" = ANY (ARRAY['manual'::"text", 'project'::"text", 'priority'::"text", 'time'::"text"]))),
    CONSTRAINT "time_planner_preferences_reminder_offsets_minutes_check" CHECK (((COALESCE("array_ndims"("reminder_offsets_minutes"), 1) = 1) AND ("cardinality"("reminder_offsets_minutes") <= 4) AND ("array_position"("reminder_offsets_minutes", NULL::smallint) IS NULL) AND (0 <= ALL ("reminder_offsets_minutes")) AND (1440 >= ALL ("reminder_offsets_minutes")))),
    CONSTRAINT "time_planner_preferences_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_planner_preferences_work_weekdays_check" CHECK (((COALESCE("array_ndims"("work_weekdays"), 1) = 1) AND ("cardinality"("work_weekdays") <= 7) AND ("work_weekdays" <@ '{1,2,3,4,5,6,7}'::smallint[]) AND ("array_position"("work_weekdays", NULL::smallint) IS NULL)))
);


--
-- Name: time_timer_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_timer_state" (
    "member_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "parallel_group_id" "uuid" NOT NULL,
    "primary_session_id" "uuid" NOT NULL,
    "status" "text" NOT NULL,
    "status_changed_at" timestamp with time zone NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "last_device_id" "text",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "time_timer_state_last_device_id_check" CHECK (("char_length"("last_device_id") <= 200)),
    CONSTRAINT "time_timer_state_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_timer_state_status_check" CHECK (("status" = ANY (ARRAY['running'::"text", 'paused'::"text"])))
);


--
-- Name: time_task_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_batches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "actor_member_id" "uuid" NOT NULL,
    "phase" "text" DEFAULT 'applying'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    "undo_group_id" "uuid",
    "reorder_scope" "jsonb",
    "sibling_ids" "uuid"[],
    CONSTRAINT "time_task_batches_phase_check" CHECK (("phase" = ANY (ARRAY['applying'::"text", 'applied'::"text", 'undoing'::"text", 'undone'::"text"])))
);


--
-- Name: time_work_intervals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_work_intervals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "session_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "parallel_group_id" "uuid",
    "start_at" timestamp with time zone NOT NULL,
    "end_at" timestamp with time zone,
    "tz" "text" NOT NULL,
    "closed_reason" "text",
    "needs_review" boolean DEFAULT false NOT NULL,
    "is_edited" boolean DEFAULT false NOT NULL,
    "is_time_approximate" boolean DEFAULT false NOT NULL,
    "team_id_snapshot" "uuid",
    "team_name_snapshot" "text",
    "project_id_snapshot" "uuid",
    "project_name_snapshot" "text",
    "direction_id_snapshot" "uuid",
    "direction_name_snapshot" "text",
    "task_id_snapshot" "uuid",
    "task_title_snapshot" "text",
    "task_identifier_snapshot" "text",
    "deleted_at" timestamp with time zone,
    "hidden_by_session" boolean DEFAULT false NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    CONSTRAINT "time_work_intervals_check" CHECK (("isfinite"("end_at") AND ("end_at" = "date_trunc"('second'::"text", "end_at")) AND ("end_at" > "start_at") AND ("end_at" <= ("start_at" + '24:00:00'::interval)))),
    CONSTRAINT "time_work_intervals_check1" CHECK ((("source" = 'timer'::"text") OR ("end_at" IS NOT NULL))),
    CONSTRAINT "time_work_intervals_check2" CHECK ((("source" <> 'manual'::"text") OR ("end_at" >= ("start_at" + '00:01:00'::interval)))),
    CONSTRAINT "time_work_intervals_check3" CHECK ((("source" = 'from_plan'::"text") OR (NOT "is_time_approximate"))),
    CONSTRAINT "time_work_intervals_check4" CHECK ((("end_at" IS NULL) = ("closed_reason" IS NULL))),
    CONSTRAINT "time_work_intervals_check5" CHECK (((NOT "hidden_by_session") OR ("deleted_at" IS NOT NULL))),
    CONSTRAINT "time_work_intervals_closed_reason_check" CHECK (("closed_reason" = ANY (ARRAY['user'::"text", 'switch'::"text", 'pause'::"text", 'stop'::"text", 'task_closed'::"text", 'auto_cap'::"text"]))),
    CONSTRAINT "time_work_intervals_revision_check" CHECK (("revision" > 0)),
    CONSTRAINT "time_work_intervals_source_check" CHECK (("source" = ANY (ARRAY['timer'::"text", 'manual'::"text", 'from_plan'::"text"]))),
    CONSTRAINT "time_work_intervals_start_at_check" CHECK (("isfinite"("start_at") AND ("start_at" = "date_trunc"('second'::"text", "start_at"))))
);


--
-- Name: allowed_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."allowed_users" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "auth_user_id" "uuid",
    "email" "text" NOT NULL,
    "added_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: body_site_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."body_site_catalog" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "site_code" "text" NOT NULL,
    "name_ru" "text" NOT NULL,
    "name_en" "text" NOT NULL,
    "parent_site_code" "text",
    "synonyms_ru" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "synonyms_en" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: checkup_completions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."checkup_completions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "checkup_item_id" "uuid" NOT NULL,
    "done_at" "date" NOT NULL,
    "note" "text",
    "evidence_record_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: condition_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."condition_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "condition_id" "uuid",
    "record_id" "uuid" NOT NULL,
    "status_in_record" "text" NOT NULL,
    "source_anchor" "text",
    "confidence" numeric,
    "is_llm_extracted" boolean DEFAULT true NOT NULL,
    "is_user_verified" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "proposed_name" "text",
    "proposed_icd_code" "text",
    "supporting_obs_code" "text",
    "review_decision" "text" DEFAULT 'pending'::"text" NOT NULL,
    CONSTRAINT "condition_records_confidence_check" CHECK ((("confidence" >= (0)::numeric) AND ("confidence" <= (1)::numeric))),
    CONSTRAINT "condition_records_link_or_proposal_check" CHECK ((("condition_id" IS NOT NULL) OR (("proposed_name" IS NOT NULL) AND ("btrim"("proposed_name") <> ''::"text")))),
    CONSTRAINT "condition_records_review_decision_check" CHECK (("review_decision" = ANY (ARRAY['pending'::"text", 'confirmed'::"text", 'dismissed'::"text"]))),
    CONSTRAINT "condition_records_status_in_record_check" CHECK (("status_in_record" = ANY (ARRAY['active'::"text", 'resolved'::"text", 'suspected'::"text", 'history'::"text"])))
);


--
-- Name: conditions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."conditions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "icd_name_en" "text",
    "code" "text",
    "current_status" "text" DEFAULT 'suspected'::"text" NOT NULL,
    "onset_date" "date",
    "resolved_date" "date",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    "icd_name_ru" "text",
    "is_llm_extracted" boolean DEFAULT false NOT NULL,
    "is_user_verified" boolean DEFAULT true NOT NULL,
    CONSTRAINT "conditions_current_status_check" CHECK (("current_status" = ANY (ARRAY['active'::"text", 'resolved'::"text", 'suspected'::"text", 'history'::"text"])))
);


--
-- Name: db_deploy_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."db_deploy_log" (
    "id" integer NOT NULL,
    "deployed_at" timestamp with time zone DEFAULT "now"(),
    "git_sha" "text",
    "deployer" "text" DEFAULT CURRENT_USER
);


--
-- Name: db_deploy_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "public"."db_deploy_log_id_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: db_deploy_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE "public"."db_deploy_log_id_seq" OWNED BY "public"."db_deploy_log"."id";


--
-- Name: finding_type_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."finding_type_catalog" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "finding_code" "text" NOT NULL,
    "name_ru" "text" NOT NULL,
    "name_en" "text" NOT NULL,
    "synonyms_ru" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "synonyms_en" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: mcp_oauth_authorization_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."mcp_oauth_authorization_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code_hash" "text" NOT NULL,
    "client_id" "text" NOT NULL,
    "auth_user_id" "uuid" NOT NULL,
    "user_email" "text" NOT NULL,
    "redirect_uri" "text" NOT NULL,
    "scope" "text" NOT NULL,
    "code_challenge" "text" NOT NULL,
    "code_challenge_method" "text" DEFAULT 'S256'::"text" NOT NULL,
    "resource" "text",
    "expires_at" timestamp with time zone NOT NULL,
    "consumed_at" timestamp with time zone,
    "issued_grant_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "time_consent_team_id" "uuid",
    "time_replayed_at" timestamp with time zone,
    CONSTRAINT "mcp_oauth_authorization_codes_s256_only" CHECK (("code_challenge_method" = 'S256'::"text"))
);


--
-- Name: mcp_oauth_clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."mcp_oauth_clients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "text" NOT NULL,
    "client_name" "text",
    "redirect_uris" "text"[] NOT NULL,
    "grant_types" "text"[] DEFAULT ARRAY['authorization_code'::"text", 'refresh_token'::"text"] NOT NULL,
    "response_types" "text"[] DEFAULT ARRAY['code'::"text"] NOT NULL,
    "token_endpoint_auth_method" "text" DEFAULT 'none'::"text" NOT NULL,
    "scope" "text" DEFAULT 'health:read health:write'::"text" NOT NULL,
    "client_uri" "text",
    "logo_uri" "text",
    "policy_uri" "text",
    "tos_uri" "text",
    "software_id" "text",
    "software_version" "text",
    "disabled_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "mcp_oauth_clients_redirect_uris_bounded" CHECK (("array_length"("redirect_uris", 1) <= 5)),
    CONSTRAINT "mcp_oauth_clients_redirect_uris_not_empty" CHECK (("array_length"("redirect_uris", 1) >= 1))
);


--
-- Name: mcp_oauth_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."mcp_oauth_grants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "text" NOT NULL,
    "auth_user_id" "uuid" NOT NULL,
    "user_email" "text" NOT NULL,
    "scope" "text" NOT NULL,
    "access_token_hash" "text" NOT NULL,
    "access_token_expires_at" timestamp with time zone NOT NULL,
    "refresh_token_hash" "text",
    "refresh_token_expires_at" timestamp with time zone,
    "rotated_from" "uuid",
    "revoked_at" timestamp with time zone,
    "last_used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: measurement_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."measurement_catalog" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "code" "text" NOT NULL,
    "name_ru" "text" NOT NULL,
    "name_en" "text" NOT NULL,
    "unit_ru" "text" NOT NULL,
    "unit_en" "text" NOT NULL,
    "category" "text" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "measurement_catalog_category_check" CHECK (("category" = ANY (ARRAY['basic'::"text", 'body'::"text", 'limbs'::"text", 'vital'::"text"])))
);


--
-- Name: measurements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."measurements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "catalog_id" "uuid" NOT NULL,
    "value" numeric NOT NULL,
    "measured_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "notes" "text",
    "created_by_user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: med_dose_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."med_dose_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "regimen_id" "uuid" NOT NULL,
    "scheduled_at" timestamp with time zone NOT NULL,
    "actual_at" timestamp with time zone NOT NULL,
    "planned_intake" "jsonb" NOT NULL,
    "status" "public"."med_dose_event_status" DEFAULT 'scheduled'::"public"."med_dose_event_status" NOT NULL,
    "taken_at" timestamp with time zone,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    "inventory_intake_id" "uuid"
);


--
-- Name: med_inventory_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."med_inventory_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "regimen_id" "uuid" NOT NULL,
    "event_id" "uuid",
    "type" "public"."med_inventory_transaction_type" NOT NULL,
    "amount" numeric NOT NULL,
    "unit" "text" NOT NULL,
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "inventory_intake_id" "uuid"
);


--
-- Name: medical_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."medical_records" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "created_by_user_id" "uuid" NOT NULL,
    "record_type" "public"."record_type" DEFAULT 'other'::"public"."record_type" NOT NULL,
    "record_date" "date",
    "title" "text" NOT NULL,
    "notes" "text",
    "status" "public"."record_status" DEFAULT 'draft'::"public"."record_status" NOT NULL,
    "removed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ocr_text" "text",
    "llm_summary" "text",
    "llm_keywords" "text"[],
    "search_vector" "tsvector" GENERATED ALWAYS AS ((("setweight"("to_tsvector"('"english"'::"regconfig", COALESCE("title", ''::"text")), 'A'::"char") || "setweight"("to_tsvector"('"english"'::"regconfig", COALESCE("notes", ''::"text")), 'B'::"char")) || "setweight"("to_tsvector"('"english"'::"regconfig", COALESCE("ocr_text", ''::"text")), 'C'::"char"))) STORED,
    "ocr_error" "text",
    "llm_suggested_checkup_completions" "jsonb",
    "structure_error" "text",
    "processing_run_id" "uuid",
    "processing_started_at" timestamp with time zone
);

ALTER TABLE ONLY "public"."medical_records" REPLICA IDENTITY FULL;


--
-- Name: medication_refill_snoozes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."medication_refill_snoozes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "recipient_user_id" "uuid" NOT NULL,
    "regimen_id" "uuid" NOT NULL,
    "snooze_until" "date" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_accounts" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "owner_person_id" "uuid" NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "account_kind" "text" NOT NULL,
    "account_label" "text" NOT NULL,
    "currency" character(3) NOT NULL,
    "external_account_id" "text",
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_accounts_account_kind_check" CHECK (("account_kind" = ANY (ARRAY['card'::"text", 'debit'::"text", 'credit'::"text", 'cash'::"text"])))
);


--
-- Name: money_budget_targets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_budget_targets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "category_id" "uuid" NOT NULL,
    "month_start" "date" NOT NULL,
    "target_amount" numeric NOT NULL,
    "currency" character(3) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_budget_targets_currency_check" CHECK ((("currency")::"text" = "upper"(("currency")::"text"))),
    CONSTRAINT "money_budget_targets_month_start_check" CHECK (("month_start" = ("date_trunc"('month'::"text", ("month_start")::timestamp with time zone))::"date"))
);


--
-- Name: money_cards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_cards" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_id" "uuid" NOT NULL,
    "last4" "text" NOT NULL,
    "card_label" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_categories" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "parent_id" "uuid",
    "depth" integer NOT NULL,
    "name_ru" "text" NOT NULL,
    "name_en" "text" NOT NULL,
    "slug" "text" NOT NULL,
    "archived_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "category_kind" "public"."money_category_kind" DEFAULT 'custom'::"public"."money_category_kind" NOT NULL,
    "system_key" "text",
    "canonical_category_id" "uuid" NOT NULL,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_by" "uuid",
    CONSTRAINT "money_categories_depth_check" CHECK ((("depth" >= 1) AND ("depth" <= 4)))
);


--
-- Name: money_category_rule_run_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_category_rule_run_steps" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "rule_run_id" "uuid" NOT NULL,
    "rule_id" "uuid",
    "rule_name" "text",
    "rule_kind" "public"."money_rule_kind",
    "sort_order" integer NOT NULL,
    "matched" boolean DEFAULT false NOT NULL,
    "changed_category" boolean DEFAULT false NOT NULL,
    "previous_category_id" "uuid",
    "next_category_id" "uuid",
    "decision_reason" "text" NOT NULL,
    "debug_payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_category_rule_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_category_rule_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "triggered_by_user_id" "uuid",
    "person_id" "uuid" NOT NULL,
    "trigger_source" "text" NOT NULL,
    "line_item_id" "uuid" NOT NULL,
    "transaction_id" "uuid" NOT NULL,
    "starting_category_id" "uuid",
    "final_category_id" "uuid",
    "saved" boolean DEFAULT false NOT NULL,
    "llm_tokens_prompt" integer,
    "llm_tokens_completion" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_category_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_category_rules" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "enabled" boolean DEFAULT true NOT NULL,
    "sort_order" integer NOT NULL,
    "rule_kind" "public"."money_rule_kind" NOT NULL,
    "target_category_id" "uuid",
    "match_mode" "text" DEFAULT 'all'::"text" NOT NULL,
    "scope_filter" "text" DEFAULT 'all_line_items'::"text" NOT NULL,
    "filters" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "config" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "stop_processing" boolean DEFAULT false NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_category_rules_match_mode_check" CHECK (("match_mode" = ANY (ARRAY['all'::"text", 'any'::"text"]))),
    CONSTRAINT "money_category_rules_scope_filter_check" CHECK (("scope_filter" = ANY (ARRAY['all_line_items'::"text", 'uncategorized_only'::"text", 'custom_only'::"text", 'canonical_only'::"text", 'manual_unlocked_only'::"text"])))
);


--
-- Name: money_fx_rates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_fx_rates" (
    "rate_date" "date" NOT NULL,
    "base_currency" character(3) NOT NULL,
    "quote_currency" character(3) NOT NULL,
    "rate" numeric NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_fx_rates_currency_check" CHECK (((("base_currency")::"text" = "upper"(("base_currency")::"text")) AND (("quote_currency")::"text" = "upper"(("quote_currency")::"text")) AND ("base_currency" <> "quote_currency"))),
    CONSTRAINT "money_fx_rates_rate_check" CHECK (("rate" > (0)::numeric))
);


--
-- Name: money_import_batch_brand_resolutions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_import_batch_brand_resolutions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "source_key" "text" NOT NULL,
    "source_name" "text" NOT NULL,
    "website_url" "text",
    "logo_url" "text",
    "base_color" "text",
    "base_text_color" "text",
    "suggested_brand_id" "uuid",
    "suggested_confidence" integer DEFAULT 0 NOT NULL,
    "suggested_reason" "text",
    "selected_action" "text" NOT NULL,
    "selected_brand_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_import_batch_brand_resolutions_selected_action_check" CHECK (("selected_action" = ANY (ARRAY['match_existing'::"text", 'create_new'::"text"])))
);


--
-- Name: money_import_batch_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_import_batch_rows" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "batch_id" "uuid" NOT NULL,
    "parent_row_id" "uuid",
    "row_kind" "text" NOT NULL,
    "source_row_index" integer NOT NULL,
    "source_line_index" integer,
    "status" "text" NOT NULL,
    "message" "text",
    "transaction_id" "uuid",
    "line_item_id" "uuid",
    "payload" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "receipt_request_key" "text",
    "receipt_enrichment_status" "text",
    CONSTRAINT "money_import_batch_rows_row_kind_check" CHECK (("row_kind" = ANY (ARRAY['transaction'::"text", 'line_item'::"text"]))),
    CONSTRAINT "money_import_batch_rows_status_check" CHECK (("status" = ANY (ARRAY['inserted'::"text", 'skipped'::"text", 'error'::"text"])))
);


--
-- Name: money_import_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_import_batches" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "source" "text" NOT NULL,
    "payer_person_id" "uuid" NOT NULL,
    "import_type" "text" DEFAULT 'file'::"text" NOT NULL,
    "file_path" "text",
    "meta" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "session_id" "uuid",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "window_from" timestamp with time zone,
    "window_to" timestamp with time zone,
    "parsed_through_at" timestamp with time zone,
    "parsed_transactions_count" integer DEFAULT 0 NOT NULL,
    "inserted_count" integer DEFAULT 0 NOT NULL,
    "skipped_count" integer DEFAULT 0 NOT NULL,
    "error_count" integer DEFAULT 0 NOT NULL,
    "completed_at" timestamp with time zone,
    CONSTRAINT "money_import_batches_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'completed'::"text", 'failed'::"text", 'discarded'::"text", 'rolled_back'::"text"])))
);


--
-- Name: money_import_grants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_import_grants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "created_by_auth_user_id" "uuid" DEFAULT "auth"."uid"() NOT NULL,
    "label" "text" NOT NULL,
    "token_hash" "text" NOT NULL,
    "allowed_sources" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "expires_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    "last_used_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_import_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_import_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "token_hash" "text" NOT NULL,
    "source" "text" NOT NULL,
    "payer_person_id" "uuid" NOT NULL,
    "created_by_auth_user_id" "uuid" NOT NULL,
    "status" "text" DEFAULT 'created'::"text" NOT NULL,
    "window_from" timestamp with time zone,
    "window_to" timestamp with time zone,
    "expires_at" timestamp with time zone NOT NULL,
    "revoked_at" timestamp with time zone,
    "batch_id" "uuid",
    "meta" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "grant_id" "uuid",
    CONSTRAINT "money_import_sessions_status_check" CHECK (("status" = ANY (ARRAY['created'::"text", 'running'::"text", 'completed'::"text", 'failed'::"text", 'expired'::"text", 'revoked'::"text"])))
);


--
-- Name: money_line_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_line_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transaction_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "amount" numeric NOT NULL,
    "quantity" numeric,
    "unit" "text",
    "line_status" "public"."money_line_status" DEFAULT 'final'::"public"."money_line_status" NOT NULL,
    "related_line_item_id" "uuid",
    "category_id" "uuid",
    "beneficiary_person_id" "uuid",
    "assignment_method" "public"."money_assignment_method" DEFAULT 'manual'::"public"."money_assignment_method" NOT NULL,
    "assignment_rule_id" "uuid",
    "assignment_confidence" numeric,
    "raw_payload" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "import_hash" "text",
    "category_locked_by_user" boolean DEFAULT false NOT NULL,
    "last_category_rule_id" "uuid",
    "last_category_rule_run_id" "uuid",
    "category_assigned_at" timestamp with time zone,
    "is_placeholder" boolean DEFAULT false NOT NULL
);


--
-- Name: money_mcc_canonical_category_map; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_mcc_canonical_category_map" (
    "mcc" "text" NOT NULL,
    "canonical_system_key" "text" NOT NULL,
    "canonical_category_id" "uuid",
    "description" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_transaction_brand_aliases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_transaction_brand_aliases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "brand_id" "uuid" NOT NULL,
    "source" "text" NOT NULL,
    "source_key" "text" NOT NULL,
    "source_name" "text" NOT NULL,
    "website_url" "text",
    "logo_url" "text",
    "base_color" "text",
    "base_text_color" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_transaction_brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_transaction_brands" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "website_url" "text",
    "logo_url" "text",
    "base_color" "text",
    "base_text_color" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: money_transaction_edit_audits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_transaction_edit_audits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "transaction_id" "uuid" NOT NULL,
    "entity_kind" "text" NOT NULL,
    "entity_id" "uuid" NOT NULL,
    "before_snapshot" "jsonb" NOT NULL,
    "after_snapshot" "jsonb" NOT NULL,
    "edited_by_auth_user_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_transaction_edit_audits_entity_kind_check" CHECK (("entity_kind" = ANY (ARRAY['transaction'::"text", 'line_item'::"text"])))
);


--
-- Name: money_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_transactions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "payer_person_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "external_id" "text",
    "posted_at" timestamp with time zone NOT NULL,
    "amount" numeric NOT NULL,
    "currency" character(3) NOT NULL,
    "transaction_type" "public"."money_transaction_type" NOT NULL,
    "status" "public"."money_transaction_status" DEFAULT 'posted'::"public"."money_transaction_status" NOT NULL,
    "merchant_name" "text",
    "mcc" "text",
    "comment" "text",
    "is_transfer" boolean DEFAULT false NOT NULL,
    "transfer_group_id" "uuid",
    "raw_payload" "jsonb",
    "dedupe_hash" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "card_id" "uuid",
    "source_comment" "text",
    "cashback_amount" numeric,
    "cashback_currency" "text",
    "brand_id" "uuid",
    "operation_icon_url" "text",
    "source_category_id" "text",
    "source_category_name" "text",
    "receipt_request_key" "text",
    "receipt_enrichment_status" "text"
);


--
-- Name: money_transfer_self_aliases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."money_transfer_self_aliases" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "alias" "text" NOT NULL,
    "normalized_alias" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "money_transfer_self_aliases_alias_check" CHECK (("btrim"("alias") <> ''::"text")),
    CONSTRAINT "money_transfer_self_aliases_normalized_alias_check" CHECK (("btrim"("normalized_alias") <> ''::"text"))
);


--
-- Name: notification_digests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."notification_digests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "auth_user_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "scheduled_at" timestamp with time zone NOT NULL,
    "payload_json" "jsonb" NOT NULL,
    "sent_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "window_start" timestamp with time zone,
    "window_end" timestamp with time zone,
    "person_id" "uuid"
);


--
-- Name: notification_routing; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."notification_routing" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "recipient_user_id" "uuid" NOT NULL,
    "person_id" "uuid" NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    "custom_prefix" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: observation_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."observation_catalog" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "obs_code" "text" NOT NULL,
    "name_ru" "text" NOT NULL,
    "name_en" "text" NOT NULL,
    "canonical_unit" "text" NOT NULL,
    "synonyms_ru" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "synonyms_en" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "accepted_units" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "default_ref_low" numeric,
    "default_ref_high" numeric
);


--
-- Name: persons; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."persons" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "species" "text",
    "birthday" "date",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "auth_user_id" "uuid",
    "sex" "text",
    "breed" "text",
    CONSTRAINT "persons_kind_check" CHECK (("kind" = ANY (ARRAY['human'::"text", 'pet'::"text"]))),
    CONSTRAINT "persons_sex_check" CHECK ((("sex" IS NULL) OR ("sex" = ANY (ARRAY['male'::"text", 'female'::"text", 'other'::"text"]))))
);


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."push_subscriptions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "auth_user_id" "uuid" NOT NULL,
    "endpoint" "text" NOT NULL,
    "p256dh" "text" NOT NULL,
    "auth" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


--
-- Name: record_attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."record_attachments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "record_id" "uuid" NOT NULL,
    "storage_path" "text" NOT NULL,
    "mime_type" "text" NOT NULL,
    "original_filename" "text" NOT NULL,
    "file_size" bigint,
    "sort_order" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "content_sha256" "text",
    CONSTRAINT "record_attachments_content_sha256_format_check" CHECK ((("content_sha256" IS NULL) OR ("content_sha256" ~ '^[0-9a-f]{64}$'::"text")))
);


--
-- Name: record_extraction_issues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."record_extraction_issues" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "record_id" "uuid" NOT NULL,
    "entity_kind" "text" NOT NULL,
    "entity_label" "text",
    "field" "text",
    "received" "text",
    "resolution" "text" NOT NULL,
    "applied_fallback" "text",
    "detail" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "record_extraction_issues_resolution_check" CHECK (("resolution" = ANY (ARRAY['replaced_with_default'::"text", 'dropped'::"text"])))
);


--
-- Name: record_findings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."record_findings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "person_id" "uuid" NOT NULL,
    "record_id" "uuid" NOT NULL,
    "finding_type_id" "uuid",
    "finding_code" "text",
    "finding_type_text" "text" NOT NULL,
    "body_site_id" "uuid",
    "site_code" "text",
    "body_site_text" "text",
    "size_mm" numeric,
    "count" integer DEFAULT 1,
    "severity" "text" DEFAULT 'unknown'::"text" NOT NULL,
    "laterality" "text" DEFAULT 'none'::"text" NOT NULL,
    "morphology" "text",
    "description" "text",
    "histology" "text",
    "finding_date" "date",
    "source_anchor" "text" NOT NULL,
    "is_llm_extracted" boolean DEFAULT true NOT NULL,
    "is_user_verified" boolean DEFAULT false NOT NULL,
    "confidence" numeric,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolution_status" "text" DEFAULT 'observed'::"text" NOT NULL,
    CONSTRAINT "record_findings_laterality_check" CHECK (("laterality" = ANY (ARRAY['left'::"text", 'right'::"text", 'bilateral'::"text", 'none'::"text"]))),
    CONSTRAINT "record_findings_resolution_status_check" CHECK (("resolution_status" = ANY (ARRAY['observed'::"text", 'resolved'::"text"]))),
    CONSTRAINT "record_findings_severity_check" CHECK (("severity" = ANY (ARRAY['mild'::"text", 'moderate'::"text", 'severe'::"text", 'unknown'::"text"])))
);


--
-- Name: record_observations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."record_observations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "record_id" "uuid" NOT NULL,
    "catalog_id" "uuid",
    "obs_code" "text",
    "obs_name" "text" NOT NULL,
    "value_numeric" numeric,
    "value_text" "text",
    "unit" "text",
    "value_canonical" numeric,
    "unit_canonical" "text",
    "ref_range_text" "text",
    "ref_range_low" numeric,
    "ref_range_high" numeric,
    "status" "text",
    "is_llm_extracted" boolean DEFAULT true NOT NULL,
    "is_user_verified" boolean DEFAULT false NOT NULL,
    "confidence" numeric,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ref_range_low_canonical" numeric,
    "ref_range_high_canonical" numeric,
    "is_applied" boolean DEFAULT true NOT NULL,
    CONSTRAINT "record_observations_status_check" CHECK (("status" = ANY (ARRAY['normal'::"text", 'low'::"text", 'high'::"text", 'critical_low'::"text", 'critical_high'::"text", 'unknown'::"text"])))
);


--
-- Name: time_activity_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_activity_outbox" (
    "activity_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "enqueued_at" timestamp with time zone DEFAULT "statement_timestamp"() NOT NULL,
    "processed_at" timestamp with time zone,
    "attempts" integer DEFAULT 0 NOT NULL,
    "last_error" "text",
    CONSTRAINT "time_activity_outbox_attempts_check" CHECK (("attempts" >= 0))
);


--
-- Name: time_activity_seq_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE "public"."time_activity" ALTER COLUMN "seq" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."time_activity_seq_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: time_audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_audit_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "actor_member_id" "uuid",
    "actor_kind" "text" NOT NULL,
    "via" "text" NOT NULL,
    "action" "text" NOT NULL,
    "target_type" "text" NOT NULL,
    "target_id" "uuid",
    "before" "jsonb",
    "after" "jsonb",
    "draft_id" "uuid",
    "request_id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    CONSTRAINT "time_audit_events_actor_kind_check" CHECK (("actor_kind" = ANY (ARRAY['human'::"text", 'agent'::"text", 'system'::"text"]))),
    CONSTRAINT "time_audit_events_via_check" CHECK (("via" = ANY (ARRAY['web'::"text", 'mcp'::"text", 'system'::"text", 'calendar_sync'::"text", 'migration'::"text", 'allowlist_sync'::"text", 'db'::"text"])))
);


--
-- Name: time_calendar_channels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_channels" (
    "channel_id" "uuid" NOT NULL,
    "account_id" "uuid" NOT NULL,
    "calendar_id" "uuid",
    "resource_id" "text" NOT NULL,
    "registered_at" timestamp with time zone NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "retired_at" timestamp with time zone,
    "last_message_number" numeric(20,0) DEFAULT 0 NOT NULL,
    "last_notification_at" timestamp with time zone,
    CONSTRAINT "time_calendar_channels_check" CHECK (("isfinite"("expires_at") AND ("expires_at" > "registered_at"))),
    CONSTRAINT "time_calendar_channels_last_message_number_check" CHECK (("last_message_number" >= (0)::numeric)),
    CONSTRAINT "time_calendar_channels_resource_id_check" CHECK ((("char_length"("resource_id") >= 1) AND ("char_length"("resource_id") <= 1024)))
);


--
-- Name: time_calendar_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_credentials" (
    "account_id" "uuid" NOT NULL,
    "refresh_token_enc" "text" NOT NULL,
    "key_version" integer NOT NULL,
    "enc_nonce" "text" NOT NULL,
    "issued_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "time_calendar_credentials_enc_nonce_check" CHECK ((("char_length"("enc_nonce") >= 16) AND ("char_length"("enc_nonce") <= 64))),
    CONSTRAINT "time_calendar_credentials_key_version_check" CHECK (("key_version" > 0)),
    CONSTRAINT "time_calendar_credentials_refresh_token_enc_check" CHECK ((("char_length"("refresh_token_enc") >= 24) AND ("char_length"("refresh_token_enc") <= 32768)))
);


--
-- Name: time_calendar_ignored; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_ignored" (
    "calendar_id" "uuid" NOT NULL,
    "scope" "text" NOT NULL,
    "provider_event_id" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "time_calendar_ignored_scope_check" CHECK (("scope" = ANY (ARRAY['event'::"text", 'series'::"text"])))
);


--
-- Name: time_calendar_oauth_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_oauth_states" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "state_hash" "text" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "auth_user_id" "uuid" NOT NULL,
    "session_id" "uuid" NOT NULL,
    "pkce_verifier" "text",
    "access_mode" "text" NOT NULL,
    "account_id" "uuid",
    "expires_at" timestamp with time zone DEFAULT ("now"() + '00:10:00'::interval) NOT NULL,
    "consumed_at" timestamp with time zone,
    CONSTRAINT "time_calendar_oauth_states_access_mode_check" CHECK (("access_mode" = ANY (ARRAY['read_only'::"text", 'read_write'::"text"]))),
    CONSTRAINT "time_calendar_oauth_states_check" CHECK ((("consumed_at" IS NULL) = ("pkce_verifier" IS NOT NULL))),
    CONSTRAINT "time_calendar_oauth_states_pkce_verifier_check" CHECK (("pkce_verifier" ~ '^[a-zA-Z0-9._~-]{43,128}$'::"text")),
    CONSTRAINT "time_calendar_oauth_states_state_hash_check" CHECK (("state_hash" ~ '^[a-f0-9]{64}$'::"text"))
);


--
-- Name: time_calendar_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_outbox" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "account_id" "uuid" NOT NULL,
    "link_id" "uuid" NOT NULL,
    "op" "text" NOT NULL,
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "send_updates" "text" DEFAULT 'none'::"text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "worker_id" "uuid",
    "attempts" integer DEFAULT 0 NOT NULL,
    "local_revision" integer,
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_error_code" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "done_at" timestamp with time zone,
    "delete_etag" "text",
    CONSTRAINT "time_calendar_outbox_attempts_check" CHECK (("attempts" >= 0)),
    CONSTRAINT "time_calendar_outbox_check" CHECK ((("status" = 'in_flight'::"text") = ("worker_id" IS NOT NULL))),
    CONSTRAINT "time_calendar_outbox_last_error_code_check" CHECK (("last_error_code" ~ '^[a-zA-Z0-9_]{1,80}$'::"text")),
    CONSTRAINT "time_calendar_outbox_op_check" CHECK (("op" = ANY (ARRAY['insert'::"text", 'patch'::"text", 'delete'::"text"]))),
    CONSTRAINT "time_calendar_outbox_payload_check" CHECK ((("jsonb_typeof"("payload") = 'object'::"text") AND (("payload" - ARRAY['title'::"text", 'start'::"text", 'end'::"text", 'all_day'::"text", 'time_zone'::"text", 'notes'::"text", 'location'::"text"]) = '{}'::"jsonb"))),
    CONSTRAINT "time_calendar_outbox_send_updates_check" CHECK (("send_updates" = ANY (ARRAY['none'::"text", 'all'::"text"]))),
    CONSTRAINT "time_calendar_outbox_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'in_flight'::"text", 'done'::"text", 'failed'::"text", 'dead'::"text"])))
);


--
-- Name: time_calendar_pending_deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_pending_deletions" (
    "calendar_id" "uuid" NOT NULL,
    "provider_event_id" "text" NOT NULL,
    "event" "jsonb" NOT NULL,
    "held" boolean DEFAULT false NOT NULL
);


--
-- Name: time_calendar_sync_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_calendar_sync_log" (
    "id" bigint NOT NULL,
    "account_id" "uuid" NOT NULL,
    "at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "result" "text" NOT NULL,
    "error_code" "text",
    CONSTRAINT "time_calendar_sync_log_error_code_check" CHECK (("error_code" ~ '^[a-zA-Z0-9_]{1,80}$'::"text")),
    CONSTRAINT "time_calendar_sync_log_result_check" CHECK (("result" = ANY (ARRAY['ok'::"text", 'error'::"text", 'held'::"text"])))
);


--
-- Name: time_calendar_sync_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE "public"."time_calendar_sync_log" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."time_calendar_sync_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: time_directions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_directions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "project_id" "uuid" NOT NULL,
    "parent_id" "uuid",
    "name" "text" NOT NULL,
    "color_index" smallint DEFAULT 0 NOT NULL,
    "closed_at" timestamp with time zone,
    "workspace_id" "uuid" NOT NULL,
    "sort_order" numeric DEFAULT 0 NOT NULL,
    "deleted_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    CONSTRAINT "time_catalog_directions_color_check" CHECK ((("color_index" >= 0) AND ("color_index" <= 4))),
    CONSTRAINT "time_catalog_directions_name_check" CHECK (("name" ~ '[^[:space:]]'::"text")),
    CONSTRAINT "time_catalog_directions_parent_check" CHECK (("id" <> "parent_id")),
    CONSTRAINT "time_directions_revision_catalog" CHECK (("revision" > 0))
);


--
-- Name: time_draft_apply_contexts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_draft_apply_contexts" (
    "transaction_id" "xid8" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "draft_id" "uuid" NOT NULL,
    "agent_member_id" "uuid" NOT NULL,
    "confirmer_member_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL
);


--
-- Name: time_draft_client_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_draft_client_requests" (
    "draft_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "agent_member_id" "uuid" NOT NULL,
    "consented_team_id" "uuid",
    "client_token" "text" NOT NULL,
    CONSTRAINT "time_draft_client_requests_client_token_check" CHECK ((("char_length"("client_token") >= 1) AND ("char_length"("client_token") <= 64)))
);


--
-- Name: time_draft_op_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_draft_op_types" (
    "op_type" "text" NOT NULL,
    "domain" "text" NOT NULL,
    "attention" "text" NOT NULL,
    "personal" boolean NOT NULL,
    "needs_expected_revision" boolean NOT NULL,
    "enabled" boolean DEFAULT true NOT NULL,
    CONSTRAINT "time_draft_op_types_attention_check" CHECK (("attention" = ANY (ARRAY['normal'::"text", 'attention'::"text"]))),
    CONSTRAINT "time_draft_op_types_check" CHECK (("op_type" ~~ ("domain" || '.%'::"text"))),
    CONSTRAINT "time_draft_op_types_domain_check" CHECK (("domain" = ANY (ARRAY['task'::"text", 'plan'::"text", 'interval'::"text", 'session'::"text"])))
);


--
-- Name: time_event_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_event_types" (
    "code" "text" NOT NULL,
    "entity_type" "text" NOT NULL,
    "owner_section" "text" NOT NULL,
    "category" "text" NOT NULL,
    "undoable" boolean DEFAULT false NOT NULL,
    "undo_handler" "text",
    "quiet_in_grace" boolean DEFAULT false NOT NULL,
    "visibility_class" "text" DEFAULT 'entity'::"text" NOT NULL,
    "notify_types" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "i18n_key" "text" NOT NULL,
    "template_ru" "text" NOT NULL,
    "template_en" "text" NOT NULL,
    "aliases" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    CONSTRAINT "time_event_types_category_check" CHECK (("category" = ANY (ARRAY['create'::"text", 'update'::"text", 'state'::"text", 'move'::"text", 'trash'::"text", 'collab'::"text", 'time'::"text", 'system'::"text", 'access'::"text"]))),
    CONSTRAINT "time_event_types_check" CHECK (("undoable" = ("undo_handler" IS NOT NULL))),
    CONSTRAINT "time_event_types_code_check" CHECK (("code" ~ '^[a-z][a-z_]*[.][a-z][a-z_]*$'::"text")),
    CONSTRAINT "time_event_types_entity_type_check" CHECK (("entity_type" ~ '^[a-z][a-z_]*$'::"text")),
    CONSTRAINT "time_event_types_i18n_key_check" CHECK (("btrim"("i18n_key") <> ''::"text")),
    CONSTRAINT "time_event_types_owner_section_check" CHECK (("owner_section" ~ '^S[1-8]$'::"text")),
    CONSTRAINT "time_event_types_template_en_check" CHECK (("btrim"("template_en") <> ''::"text")),
    CONSTRAINT "time_event_types_template_ru_check" CHECK (("btrim"("template_ru") <> ''::"text")),
    CONSTRAINT "time_event_types_undo_handler_check" CHECK (("btrim"("undo_handler") <> ''::"text")),
    CONSTRAINT "time_event_types_visibility_class_check" CHECK (("visibility_class" = ANY (ARRAY['entity'::"text", 'subject'::"text", 'actor_admin'::"text"])))
);


--
-- Name: time_focus_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_focus_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "parallel_group_id" "uuid" NOT NULL,
    "session_id" "uuid",
    "task_id" "uuid",
    "kind" "text" NOT NULL,
    "at" timestamp with time zone NOT NULL,
    "device_id" "text",
    CONSTRAINT "time_focus_events_device_id_check" CHECK (("char_length"("device_id") <= 200)),
    CONSTRAINT "time_focus_events_kind_check" CHECK (("kind" = ANY (ARRAY['start'::"text", 'pause'::"text", 'resume'::"text", 'stop'::"text", 'switch'::"text", 'parallel_add'::"text", 'parallel_remove'::"text", 'auto_stop'::"text"])))
);


--
-- Name: time_goal_directions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_goal_directions" (
    "goal_id" "uuid" NOT NULL,
    "direction_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "bound_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "time_goal_directions_mode_check" CHECK (("mode" = ANY (ARRAY['include'::"text", 'exclude'::"text"])))
);


--
-- Name: time_goal_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_goal_tasks" (
    "goal_id" "uuid" NOT NULL,
    "task_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "bound_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "time_goal_tasks_mode_check" CHECK (("mode" = ANY (ARRAY['include'::"text", 'exclude'::"text"])))
);


--
-- Name: time_goal_work_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_goal_work_snapshots" (
    "goal_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "team_id" "uuid",
    "task_id" "uuid" NOT NULL,
    "work" "tstzmultirange" NOT NULL
);


--
-- Name: time_live_updates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_live_updates" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "scope_id" "uuid" NOT NULL,
    "feature" "text" NOT NULL,
    "changed_at" timestamp with time zone NOT NULL,
    CONSTRAINT "time_live_updates_feature_check" CHECK (("feature" = ANY (ARRAY['timer'::"text", 'inbox'::"text", 'drafts'::"text", 'plans'::"text", 'tasks'::"text", 'goals'::"text", 'preferences'::"text"])))
);


--
-- Name: time_member_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_member_settings" (
    "member_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "time_zone" "text",
    "closed_on_top" boolean DEFAULT false NOT NULL,
    "show_time_tracking" boolean DEFAULT true NOT NULL,
    "default_team_id" "uuid",
    "prefs" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_member_settings_prefs_check" CHECK (("jsonb_typeof"("prefs") = 'object'::"text"))
);


--
-- Name: time_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "kind" "text" DEFAULT 'human'::"text" NOT NULL,
    "role" "text" DEFAULT 'member'::"text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "deactivated_at" timestamp with time zone,
    "deactivated_by" "uuid",
    "deactivation_reason" "text",
    "display_name" "text" NOT NULL,
    "handle" "text" NOT NULL,
    "avatar_url" "text",
    "origin" "text" DEFAULT 'manual'::"text" NOT NULL,
    "email" "text",
    "auth_user_id" "uuid",
    "person_id" "uuid",
    "agent_client_id" "text",
    "sponsor_member_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_members_check" CHECK ((("kind" = 'agent'::"text") = ("role" = 'agent'::"text"))),
    CONSTRAINT "time_members_check1" CHECK ((("kind" = 'agent'::"text") = ("origin" = 'agent'::"text"))),
    CONSTRAINT "time_members_check2" CHECK (
CASE "kind"
    WHEN 'human'::"text" THEN (("email" IS NOT NULL) AND ("agent_client_id" IS NULL) AND ("sponsor_member_id" IS NULL))
    ELSE (("email" IS NULL) AND ("auth_user_id" IS NULL) AND ("person_id" IS NULL) AND ("agent_client_id" IS NOT NULL) AND ("sponsor_member_id" IS NOT NULL))
END),
    CONSTRAINT "time_members_display_name_check" CHECK (("btrim"("display_name") <> ''::"text")),
    CONSTRAINT "time_members_email_check" CHECK ((("email" = "lower"("btrim"("email"))) AND ("email" <> ''::"text"))),
    CONSTRAINT "time_members_handle_check" CHECK (("handle" ~ '^[a-z0-9._-]{2,32}$'::"text")),
    CONSTRAINT "time_members_kind_check" CHECK (("kind" = ANY (ARRAY['human'::"text", 'agent'::"text"]))),
    CONSTRAINT "time_members_origin_check" CHECK (("origin" = ANY (ARRAY['manual'::"text", 'invitation'::"text", 'agent'::"text", 'migration'::"text"]))),
    CONSTRAINT "time_members_role_check" CHECK (("role" = ANY (ARRAY['owner'::"text", 'admin'::"text", 'member'::"text", 'guest'::"text", 'agent'::"text"]))),
    CONSTRAINT "time_members_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'deactivated'::"text"])))
);


--
-- Name: time_notification_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_notification_deliveries" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "notification_id" "uuid" NOT NULL,
    "digest_id" "uuid",
    "scheduled_at" timestamp with time zone NOT NULL,
    "next_attempt_at" timestamp with time zone NOT NULL,
    "lease_until" timestamp with time zone,
    "attempt_count" integer DEFAULT 0 NOT NULL,
    "attempt_log" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "finished_at" timestamp with time zone,
    "suppressed_reason" "text",
    CONSTRAINT "time_notification_deliveries_attempt_count_check" CHECK ((("attempt_count" >= 0) AND ("attempt_count" <= 3))),
    CONSTRAINT "time_notification_deliveries_attempt_log_check" CHECK (("jsonb_typeof"("attempt_log") = 'array'::"text"))
);


--
-- Name: time_notification_prefs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_notification_prefs" (
    "member_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "category" "text" NOT NULL,
    "web_push" boolean NOT NULL,
    "email" "text" DEFAULT 'off'::"text" NOT NULL,
    CONSTRAINT "time_notification_prefs_category_check" CHECK (("category" ~ '^[a-z][a-z_]*$'::"text")),
    CONSTRAINT "time_notification_prefs_email_check" CHECK (("email" = ANY (ARRAY['off'::"text", 'digest'::"text", 'instant'::"text"])))
);


--
-- Name: time_notification_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_notification_types" (
    "type" "text" NOT NULL,
    "category" "text" NOT NULL,
    "entity_type" "text" NOT NULL,
    "class" "text" NOT NULL,
    "priority" "text" NOT NULL,
    "web_push_default" boolean NOT NULL,
    CONSTRAINT "time_notification_types_class_check" CHECK (("class" = ANY (ARRAY['persistent'::"text", 'transient'::"text"]))),
    CONSTRAINT "time_notification_types_priority_check" CHECK (("priority" = ANY (ARRAY['important'::"text", 'other'::"text"]))),
    CONSTRAINT "time_notification_types_type_check" CHECK (("type" ~ '^[a-z][a-z_]*[.][a-z][a-z_]*$'::"text"))
);


--
-- Name: time_plan_create_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_plan_create_requests" (
    "workspace_id" "uuid" NOT NULL,
    "actor_member_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "plan_id" "uuid" NOT NULL,
    "payload_digest" "bytea" NOT NULL
);


--
-- Name: time_project_teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_project_teams" (
    "workspace_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "added_via" "text" DEFAULT 'manual'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    CONSTRAINT "time_project_teams_added_via_check" CHECK (("added_via" = ANY (ARRAY['manual'::"text", 'task'::"text", 'migration'::"text"])))
);


--
-- Name: time_projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_projects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "lead_team_id" "uuid" NOT NULL,
    "color_index" smallint DEFAULT 0 NOT NULL,
    "icon" "text",
    "closed_at" timestamp with time zone,
    "workspace_id" "uuid" NOT NULL,
    "sort_order" numeric DEFAULT 0 NOT NULL,
    "deleted_at" timestamp with time zone,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "number" integer NOT NULL,
    "kind" "text" DEFAULT 'area'::"text" NOT NULL,
    "status" "text" DEFAULT 'started'::"text" NOT NULL,
    "summary" "text",
    "description" "text",
    "priority" smallint DEFAULT 0 NOT NULL,
    "lead_member_id" "uuid",
    "start_date" "date",
    "start_precision" "text",
    "target_date" "date",
    "target_precision" "text",
    "progress_basis" "text" NOT NULL,
    "update_schedule" "text" DEFAULT 'never'::"text" NOT NULL,
    "update_schedule_rule" "jsonb",
    "started_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "canceled_at" timestamp with time zone,
    CONSTRAINT "time_catalog_projects_color_check" CHECK ((("color_index" >= 0) AND ("color_index" <= 4))),
    CONSTRAINT "time_catalog_projects_name_check" CHECK ((("name" ~ '[^[:space:]]'::"text") AND ("char_length"("name") <= 200))),
    CONSTRAINT "time_project_date_order" CHECK (("start_date" <= "target_date")),
    CONSTRAINT "time_project_positive_number" CHECK (("number" > 0)),
    CONSTRAINT "time_project_schedule_check" CHECK (((("update_schedule" = 'custom'::"text") = ("update_schedule_rule" IS NOT NULL)) AND (("update_schedule_rule" IS NULL) OR ("jsonb_typeof"("update_schedule_rule") = 'object'::"text")))),
    CONSTRAINT "time_project_start_boundary" CHECK (((("start_date" IS NULL) AND ("start_precision" IS NULL)) OR (("start_date" IS NOT NULL) AND ("start_precision" IS NOT NULL) AND "isfinite"("start_date") AND
CASE "start_precision"
    WHEN 'day'::"text" THEN true
    WHEN 'month'::"text" THEN (EXTRACT(day FROM "start_date") = (1)::numeric)
    WHEN 'quarter'::"text" THEN ((EXTRACT(day FROM "start_date") = (1)::numeric) AND (EXTRACT(month FROM "start_date") = ANY (ARRAY[(1)::numeric, (4)::numeric, (7)::numeric, (10)::numeric])))
    WHEN 'half'::"text" THEN ((EXTRACT(day FROM "start_date") = (1)::numeric) AND (EXTRACT(month FROM "start_date") = ANY (ARRAY[(1)::numeric, (7)::numeric])))
    WHEN 'year'::"text" THEN ((EXTRACT(day FROM "start_date") = (1)::numeric) AND (EXTRACT(month FROM "start_date") = (1)::numeric))
    ELSE false
END))),
    CONSTRAINT "time_project_status_dates" CHECK (((("status" = 'completed'::"text") = ("completed_at" IS NOT NULL)) AND (("status" = 'canceled'::"text") = ("canceled_at" IS NOT NULL)) AND (NOT ("closed_at" IS DISTINCT FROM COALESCE("completed_at", "canceled_at"))))),
    CONSTRAINT "time_project_target_boundary" CHECK (((("target_date" IS NULL) AND ("target_precision" IS NULL)) OR (("target_date" IS NOT NULL) AND ("target_precision" IS NOT NULL) AND "isfinite"("target_date") AND
CASE "target_precision"
    WHEN 'day'::"text" THEN true
    WHEN 'month'::"text" THEN (EXTRACT(day FROM ("target_date" + 1)) = (1)::numeric)
    WHEN 'quarter'::"text" THEN ((EXTRACT(day FROM ("target_date" + 1)) = (1)::numeric) AND (EXTRACT(month FROM ("target_date" + 1)) = ANY (ARRAY[(1)::numeric, (4)::numeric, (7)::numeric, (10)::numeric])))
    WHEN 'half'::"text" THEN ((EXTRACT(day FROM ("target_date" + 1)) = (1)::numeric) AND (EXTRACT(month FROM ("target_date" + 1)) = ANY (ARRAY[(1)::numeric, (7)::numeric])))
    WHEN 'year'::"text" THEN ((EXTRACT(day FROM ("target_date" + 1)) = (1)::numeric) AND (EXTRACT(month FROM ("target_date" + 1)) = (1)::numeric))
    ELSE false
END))),
    CONSTRAINT "time_projects_description_check" CHECK (("char_length"("description") <= 65536)),
    CONSTRAINT "time_projects_kind_check" CHECK (("kind" = ANY (ARRAY['area'::"text", 'delivery'::"text"]))),
    CONSTRAINT "time_projects_priority_check" CHECK ((("priority" >= 0) AND ("priority" <= 4))),
    CONSTRAINT "time_projects_progress_basis_check" CHECK (("progress_basis" = ANY (ARRAY['count'::"text", 'estimate'::"text"]))),
    CONSTRAINT "time_projects_revision_catalog" CHECK (("revision" > 0)),
    CONSTRAINT "time_projects_status_check" CHECK (("status" = ANY (ARRAY['backlog'::"text", 'planned'::"text", 'started'::"text", 'paused'::"text", 'completed'::"text", 'canceled'::"text"]))),
    CONSTRAINT "time_projects_summary_check" CHECK (("char_length"("summary") <= 255)),
    CONSTRAINT "time_projects_update_schedule_check" CHECK (("update_schedule" = ANY (ARRAY['default'::"text", 'custom'::"text", 'never'::"text"])))
);


--
-- Name: time_recurrence_exceptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_recurrence_exceptions" (
    "workspace_id" "uuid" NOT NULL,
    "series_id" "uuid" NOT NULL,
    "occurrence_date" "date" NOT NULL,
    "kind" "text" NOT NULL,
    "replacement" "jsonb",
    "permanent" boolean DEFAULT false NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "time_recurrence_exceptions_kind_check" CHECK (("kind" = ANY (ARRAY['skip'::"text", 'replace'::"text"]))),
    CONSTRAINT "time_recurrence_exceptions_occurrence_date_check" CHECK ("isfinite"("occurrence_date")),
    CONSTRAINT "time_recurrence_exceptions_replacement_check" CHECK (("jsonb_typeof"("replacement") = 'object'::"text"))
);


--
-- Name: time_recurrence_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_recurrence_requests" (
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "series_id" "uuid" NOT NULL,
    "payload_digest" "bytea" NOT NULL
);


--
-- Name: time_strategy_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_strategy_counters" (
    "workspace_id" "uuid" NOT NULL,
    "next_project_number" integer DEFAULT 1 NOT NULL,
    "next_initiative_number" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_strategy_counters_next_initiative_number_check" CHECK (("next_initiative_number" > 0)),
    CONSTRAINT "time_strategy_counters_next_project_number_check" CHECK (("next_project_number" > 0))
);


--
-- Name: time_strategy_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_strategy_settings" (
    "workspace_id" "uuid" NOT NULL,
    "initiatives_enabled" boolean DEFAULT false NOT NULL,
    "initiative_max_depth" smallint DEFAULT 3 NOT NULL,
    "project_reminders" "jsonb" DEFAULT '{"hour": 10, "enabled": false, "weekday": 1, "followups": [1, 2], "interval_days": 7}'::"jsonb" NOT NULL,
    "initiative_reminders" "jsonb" DEFAULT '{"hour": 10, "enabled": false, "weekday": 1, "followups": [1, 2], "interval_days": 14}'::"jsonb" NOT NULL,
    "default_progress_basis" "text" DEFAULT 'count'::"text" NOT NULL,
    "revision" integer DEFAULT 1 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    CONSTRAINT "time_strategy_settings_default_progress_basis_check" CHECK (("default_progress_basis" = ANY (ARRAY['count'::"text", 'estimate'::"text"]))),
    CONSTRAINT "time_strategy_settings_initiative_max_depth_check" CHECK ((("initiative_max_depth" >= 1) AND ("initiative_max_depth" <= 5))),
    CONSTRAINT "time_strategy_settings_initiative_reminders_check" CHECK (("jsonb_typeof"("initiative_reminders") = 'object'::"text")),
    CONSTRAINT "time_strategy_settings_project_reminders_check" CHECK (("jsonb_typeof"("project_reminders") = 'object'::"text")),
    CONSTRAINT "time_strategy_settings_revision_check" CHECK (("revision" > 0))
);


--
-- Name: time_task_activity_contexts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_activity_contexts" (
    "task_id" "uuid" NOT NULL,
    "group_id" "uuid" NOT NULL,
    "group_kind" "text" NOT NULL,
    "undo_of_id" "uuid",
    CONSTRAINT "time_task_activity_contexts_check" CHECK ((("group_kind" = 'undo'::"text") = ("undo_of_id" IS NOT NULL))),
    CONSTRAINT "time_task_activity_contexts_group_kind_check" CHECK (("group_kind" = ANY (ARRAY['single'::"text", 'bulk'::"text", 'cascade'::"text", 'undo'::"text"])))
);


--
-- Name: time_task_batch_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_batch_entries" (
    "batch_id" "uuid" NOT NULL,
    "task_id" "uuid" NOT NULL,
    "before_revision" integer NOT NULL,
    "before_fields" "jsonb" NOT NULL,
    "before_labels" "uuid"[] NOT NULL,
    "expected_revision" integer
);


--
-- Name: time_task_batch_families; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_batch_families" (
    "batch_id" "uuid" NOT NULL,
    "root_task_id" "uuid" NOT NULL,
    "expected_members" "uuid"[]
);


--
-- Name: time_task_batch_labels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_batch_labels" (
    "batch_id" "uuid" NOT NULL,
    "label_id" "uuid" NOT NULL,
    "expected_revision" integer NOT NULL
);


--
-- Name: time_task_batch_project_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_batch_project_links" (
    "batch_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "event_id" "uuid" NOT NULL,
    "expected_revision" integer
);


--
-- Name: time_task_completion_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_completion_entries" (
    "completion_id" "uuid" NOT NULL,
    "task_id" "uuid" NOT NULL,
    "before_state_id" "uuid" NOT NULL,
    "target_state_id" "uuid",
    "before_started_at" timestamp with time zone,
    "before_completed_at" timestamp with time zone,
    "before_canceled_at" timestamp with time zone,
    "expected_revision" integer NOT NULL,
    "event_id" "uuid",
    "in_root_family" boolean DEFAULT true NOT NULL,
    CONSTRAINT "time_task_completion_entries_expected_revision_check" CHECK (("expected_revision" > 0))
);


--
-- Name: time_task_completions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_completions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "actor_member_id" "uuid" NOT NULL,
    "root_task_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "phase" "text" DEFAULT 'applying'::"text" NOT NULL,
    "undo_group_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "time_task_completions_mode_check" CHECK (("mode" = ANY (ARRAY['parent'::"text", 'all'::"text"]))),
    CONSTRAINT "time_task_completions_phase_check" CHECK (("phase" = ANY (ARRAY['applying'::"text", 'completed'::"text", 'undoing'::"text", 'undone'::"text"])))
);


--
-- Name: time_task_create_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_create_requests" (
    "workspace_id" "uuid" NOT NULL,
    "creator_member_id" "uuid" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "task_id" "uuid" NOT NULL,
    "payload_digest" "bytea" NOT NULL,
    CONSTRAINT "time_task_create_requests_payload_digest_check" CHECK (("octet_length"("payload_digest") = 32))
);


--
-- Name: time_task_duplicate_resets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_duplicate_resets" (
    "task_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "state_id" "uuid" NOT NULL
);


--
-- Name: time_task_identifiers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_identifiers" (
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "number" integer NOT NULL,
    "task_id" "uuid" NOT NULL,
    "identifier" "text" NOT NULL,
    "is_current" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "time_task_identifiers_identifier_check" CHECK (("identifier" ~ '^[A-Z]{2,5}-[1-9][0-9]*$'::"text")),
    CONSTRAINT "time_task_identifiers_number_check" CHECK (("number" > 0))
);


--
-- Name: time_task_label_detachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_label_detachments" (
    "task_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL
);


--
-- Name: time_task_labels; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_labels" (
    "workspace_id" "uuid" NOT NULL,
    "task_id" "uuid" NOT NULL,
    "label_id" "uuid" NOT NULL,
    "parent_label_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid"
);


--
-- Name: time_task_relation_locks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_relation_locks" (
    "workspace_id" "uuid" NOT NULL
);


--
-- Name: time_task_relations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_task_relations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "task_id" "uuid" NOT NULL,
    "related_task_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    CONSTRAINT "time_task_relations_check" CHECK (("task_id" <> "related_task_id")),
    CONSTRAINT "time_task_relations_check1" CHECK ((("type" <> 'related'::"text") OR ("task_id" < "related_task_id"))),
    CONSTRAINT "time_task_relations_type_check" CHECK (("type" = ANY (ARRAY['blocks'::"text", 'related'::"text", 'duplicate'::"text"])))
);


--
-- Name: time_team_key_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_team_key_history" (
    "workspace_id" "uuid" NOT NULL,
    "key" "text" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "active_from" timestamp with time zone DEFAULT "now"() NOT NULL,
    "retired_at" timestamp with time zone,
    CONSTRAINT "time_team_key_history_key_check" CHECK ((("key" ~ '^[A-Z]{2,5}$'::"text") AND ("key" <> ALL (ARRAY['ADR'::"text", 'PRJ'::"text", 'INI'::"text"]))))
);


--
-- Name: time_team_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_team_members" (
    "team_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_role" "text" DEFAULT 'member'::"text" NOT NULL,
    "joined_via" "text" DEFAULT 'added'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_team_members_joined_via_check" CHECK (("joined_via" = ANY (ARRAY['auto'::"text", 'self'::"text", 'added'::"text", 'invitation'::"text", 'break_glass'::"text"]))),
    CONSTRAINT "time_team_members_team_role_check" CHECK (("team_role" = ANY (ARRAY['team_admin'::"text", 'member'::"text"])))
);


--
-- Name: time_teams; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_teams" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "key" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "icon" "text",
    "color_index" smallint DEFAULT 0 NOT NULL,
    "is_private" boolean DEFAULT false NOT NULL,
    "parent_team_id" "uuid",
    "sort_order" integer DEFAULT 0 NOT NULL,
    "archived_at" timestamp with time zone,
    "next_task_number" integer DEFAULT 1 NOT NULL,
    "estimate_unit" "text" DEFAULT 'minutes'::"text" NOT NULL,
    "subtask_max_depth" smallint DEFAULT 1 NOT NULL,
    "subtask_close_policy" "text" DEFAULT 'ask'::"text" NOT NULL,
    "auto_complete_parent" boolean DEFAULT false NOT NULL,
    "auto_start_on_timer" boolean DEFAULT true NOT NULL,
    "auto_archive_after_days" integer,
    "triage_enabled" boolean DEFAULT false NOT NULL,
    "time_zone" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_teams_auto_archive_after_days_check" CHECK (("auto_archive_after_days" > 0)),
    CONSTRAINT "time_teams_color_index_check" CHECK ((("color_index" >= 0) AND ("color_index" <= 4))),
    CONSTRAINT "time_teams_estimate_unit_check" CHECK (("estimate_unit" = ANY (ARRAY['minutes'::"text", 'points_linear'::"text", 'points_fibonacci'::"text", 'points_tshirt'::"text"]))),
    CONSTRAINT "time_teams_key_check" CHECK ((("key" ~ '^[A-Z]{2,5}$'::"text") AND ("key" <> ALL (ARRAY['ADR'::"text", 'PRJ'::"text", 'INI'::"text"])))),
    CONSTRAINT "time_teams_name_check" CHECK (("btrim"("name") <> ''::"text")),
    CONSTRAINT "time_teams_next_task_number_check" CHECK (("next_task_number" >= 1)),
    CONSTRAINT "time_teams_subtask_close_policy_check" CHECK (("subtask_close_policy" = ANY (ARRAY['ask'::"text", 'cascade'::"text", 'none'::"text"]))),
    CONSTRAINT "time_teams_subtask_max_depth_check" CHECK ((("subtask_max_depth" >= 1) AND ("subtask_max_depth" <= 8)))
);


--
-- Name: time_timer_revision_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE "public"."time_timer_revision_seq"
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: time_tracking_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_tracking_requests" (
    "workspace_id" "uuid" NOT NULL,
    "member_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "request_id" "uuid" NOT NULL,
    "payload_digest" "bytea" NOT NULL,
    "entity_id" "uuid",
    CONSTRAINT "time_tracking_requests_domain_check" CHECK (("domain" = ANY (ARRAY['manual'::"text", 'timer'::"text"])))
);


--
-- Name: time_workflow_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_workflow_states" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "workspace_id" "uuid" NOT NULL,
    "team_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "type" "text" NOT NULL,
    "color" "text" NOT NULL,
    "position" integer NOT NULL,
    "is_type_default" boolean DEFAULT false NOT NULL,
    "is_duplicate_state" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_workflow_states_check" CHECK (((NOT "is_duplicate_state") OR ("type" = 'canceled'::"text"))),
    CONSTRAINT "time_workflow_states_color_check" CHECK (("color" ~ '^#[0-9a-fA-F]{6}$'::"text")),
    CONSTRAINT "time_workflow_states_name_check" CHECK (("btrim"("name") <> ''::"text")),
    CONSTRAINT "time_workflow_states_position_check" CHECK (("position" >= 0)),
    CONSTRAINT "time_workflow_states_type_check" CHECK (("type" = ANY (ARRAY['triage'::"text", 'backlog'::"text", 'unstarted'::"text", 'started'::"text", 'completed'::"text", 'canceled'::"text"])))
);


--
-- Name: time_workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."time_workspaces" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "color_index" smallint DEFAULT 0 NOT NULL,
    "icon" "text",
    "mode" "text" DEFAULT 'family'::"text" NOT NULL,
    "time_zone" "text" DEFAULT 'UTC'::"text" NOT NULL,
    "default_locale" "text" DEFAULT 'ru'::"text" NOT NULL,
    "week_start" smallint DEFAULT 1 NOT NULL,
    "invitations_enabled" boolean DEFAULT false NOT NULL,
    "invite_policy" "text" DEFAULT 'admins'::"text" NOT NULL,
    "team_creation_policy" "text" DEFAULT 'admins'::"text" NOT NULL,
    "guest_access_enabled" boolean DEFAULT false NOT NULL,
    "auto_join_all_teams" boolean DEFAULT true NOT NULL,
    "member_time_visibility" "text" DEFAULT 'everyone'::"text" NOT NULL,
    "default_team_id" "uuid",
    "deleted_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_by" "uuid",
    "updated_by" "uuid",
    "revision" integer DEFAULT 1 NOT NULL,
    CONSTRAINT "time_workspaces_check" CHECK ((("mode" <> 'family'::"text") OR ((NOT "invitations_enabled") AND (NOT "guest_access_enabled") AND "auto_join_all_teams" AND ("invite_policy" = 'admins'::"text") AND ("team_creation_policy" = 'admins'::"text")))),
    CONSTRAINT "time_workspaces_color_index_check" CHECK ((("color_index" >= 0) AND ("color_index" <= 4))),
    CONSTRAINT "time_workspaces_default_locale_check" CHECK (("default_locale" = ANY (ARRAY['ru'::"text", 'en'::"text"]))),
    CONSTRAINT "time_workspaces_invite_policy_check" CHECK (("invite_policy" = ANY (ARRAY['admins'::"text", 'members'::"text"]))),
    CONSTRAINT "time_workspaces_member_time_visibility_check" CHECK (("member_time_visibility" = ANY (ARRAY['everyone'::"text", 'self_and_admins'::"text"]))),
    CONSTRAINT "time_workspaces_mode_check" CHECK (("mode" = ANY (ARRAY['family'::"text", 'organization'::"text"]))),
    CONSTRAINT "time_workspaces_name_check" CHECK (("btrim"("name") <> ''::"text")),
    CONSTRAINT "time_workspaces_slug_check" CHECK (("slug" ~ '^[a-z0-9-]{3,40}$'::"text")),
    CONSTRAINT "time_workspaces_team_creation_policy_check" CHECK (("team_creation_policy" = ANY (ARRAY['admins'::"text", 'members'::"text"]))),
    CONSTRAINT "time_workspaces_week_start_check" CHECK (("week_start" = 1))
);


--
-- Name: user_preferences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "public"."user_preferences" (
    "auth_user_id" "uuid" NOT NULL,
    "checkup_notification_time" time without time zone DEFAULT '09:00:00'::time without time zone NOT NULL,
    "checkup_notification_timezone" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "overdue_reminder_interval_minutes" integer DEFAULT 30 NOT NULL,
    "hidden_measurement_codes" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL
);


--
-- Name: db_deploy_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."db_deploy_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."db_deploy_log_id_seq"'::"regclass");


--
-- PostgreSQL database dump complete
--

--
-- PostgreSQL database dump
--


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

SET default_tablespace = '';

--
-- Name: allowed_users allowed_users_auth_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."allowed_users"
    ADD CONSTRAINT "allowed_users_auth_user_id_key" UNIQUE ("auth_user_id");


--
-- Name: allowed_users allowed_users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."allowed_users"
    ADD CONSTRAINT "allowed_users_email_key" UNIQUE ("email");


--
-- Name: allowed_users allowed_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."allowed_users"
    ADD CONSTRAINT "allowed_users_pkey" PRIMARY KEY ("id");


--
-- Name: body_site_catalog body_site_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."body_site_catalog"
    ADD CONSTRAINT "body_site_catalog_pkey" PRIMARY KEY ("id");


--
-- Name: body_site_catalog body_site_catalog_site_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."body_site_catalog"
    ADD CONSTRAINT "body_site_catalog_site_code_key" UNIQUE ("site_code");


--
-- Name: checkup_completions checkup_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."checkup_completions"
    ADD CONSTRAINT "checkup_completions_pkey" PRIMARY KEY ("id");


--
-- Name: checkup_items checkup_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."checkup_items"
    ADD CONSTRAINT "checkup_items_pkey" PRIMARY KEY ("id");


--
-- Name: condition_records condition_records_condition_id_record_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."condition_records"
    ADD CONSTRAINT "condition_records_condition_id_record_id_key" UNIQUE ("condition_id", "record_id");


--
-- Name: condition_records condition_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."condition_records"
    ADD CONSTRAINT "condition_records_pkey" PRIMARY KEY ("id");


--
-- Name: conditions conditions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."conditions"
    ADD CONSTRAINT "conditions_pkey" PRIMARY KEY ("id");


--
-- Name: db_deploy_log db_deploy_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."db_deploy_log"
    ADD CONSTRAINT "db_deploy_log_pkey" PRIMARY KEY ("id");


--
-- Name: finding_type_catalog finding_type_catalog_finding_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."finding_type_catalog"
    ADD CONSTRAINT "finding_type_catalog_finding_code_key" UNIQUE ("finding_code");


--
-- Name: finding_type_catalog finding_type_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."finding_type_catalog"
    ADD CONSTRAINT "finding_type_catalog_pkey" PRIMARY KEY ("id");


--
-- Name: mcp_oauth_authorization_codes mcp_oauth_authorization_codes_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_authorization_codes"
    ADD CONSTRAINT "mcp_oauth_authorization_codes_code_hash_key" UNIQUE ("code_hash");


--
-- Name: mcp_oauth_authorization_codes mcp_oauth_authorization_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_authorization_codes"
    ADD CONSTRAINT "mcp_oauth_authorization_codes_pkey" PRIMARY KEY ("id");


--
-- Name: mcp_oauth_clients mcp_oauth_clients_client_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_clients"
    ADD CONSTRAINT "mcp_oauth_clients_client_id_key" UNIQUE ("client_id");


--
-- Name: mcp_oauth_clients mcp_oauth_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_clients"
    ADD CONSTRAINT "mcp_oauth_clients_pkey" PRIMARY KEY ("id");


--
-- Name: mcp_oauth_grants mcp_oauth_grants_access_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_grants"
    ADD CONSTRAINT "mcp_oauth_grants_access_token_hash_key" UNIQUE ("access_token_hash");


--
-- Name: mcp_oauth_grants mcp_oauth_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_grants"
    ADD CONSTRAINT "mcp_oauth_grants_pkey" PRIMARY KEY ("id");


--
-- Name: mcp_oauth_grants mcp_oauth_grants_refresh_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_grants"
    ADD CONSTRAINT "mcp_oauth_grants_refresh_token_hash_key" UNIQUE ("refresh_token_hash");


--
-- Name: measurement_catalog measurement_catalog_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."measurement_catalog"
    ADD CONSTRAINT "measurement_catalog_code_key" UNIQUE ("code");


--
-- Name: measurement_catalog measurement_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."measurement_catalog"
    ADD CONSTRAINT "measurement_catalog_pkey" PRIMARY KEY ("id");


--
-- Name: measurements measurements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."measurements"
    ADD CONSTRAINT "measurements_pkey" PRIMARY KEY ("id");


--
-- Name: med_dose_events med_dose_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_dose_events"
    ADD CONSTRAINT "med_dose_events_pkey" PRIMARY KEY ("id");


--
-- Name: med_inventory_transactions med_inventory_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_inventory_transactions"
    ADD CONSTRAINT "med_inventory_transactions_pkey" PRIMARY KEY ("id");


--
-- Name: med_regimens med_regimens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_regimens"
    ADD CONSTRAINT "med_regimens_pkey" PRIMARY KEY ("id");


--
-- Name: medical_records medical_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_pkey" PRIMARY KEY ("id");


--
-- Name: medication_refill_snoozes medication_refill_snoozes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medication_refill_snoozes"
    ADD CONSTRAINT "medication_refill_snoozes_pkey" PRIMARY KEY ("id");


--
-- Name: medication_refill_snoozes medication_refill_snoozes_recipient_user_id_regimen_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medication_refill_snoozes"
    ADD CONSTRAINT "medication_refill_snoozes_recipient_user_id_regimen_id_key" UNIQUE ("recipient_user_id", "regimen_id");


--
-- Name: money_accounts money_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_accounts"
    ADD CONSTRAINT "money_accounts_pkey" PRIMARY KEY ("id");


--
-- Name: money_budget_targets money_budget_targets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_budget_targets"
    ADD CONSTRAINT "money_budget_targets_pkey" PRIMARY KEY ("id");


--
-- Name: money_cards money_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_cards"
    ADD CONSTRAINT "money_cards_pkey" PRIMARY KEY ("id");


--
-- Name: money_categories money_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_categories"
    ADD CONSTRAINT "money_categories_pkey" PRIMARY KEY ("id");


--
-- Name: money_categories money_categories_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_categories"
    ADD CONSTRAINT "money_categories_slug_key" UNIQUE ("slug");


--
-- Name: money_category_rule_run_steps money_category_rule_run_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_run_steps"
    ADD CONSTRAINT "money_category_rule_run_steps_pkey" PRIMARY KEY ("id");


--
-- Name: money_category_rule_runs money_category_rule_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_pkey" PRIMARY KEY ("id");


--
-- Name: money_category_rules money_category_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rules"
    ADD CONSTRAINT "money_category_rules_pkey" PRIMARY KEY ("id");


--
-- Name: money_fx_rates money_fx_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_fx_rates"
    ADD CONSTRAINT "money_fx_rates_pkey" PRIMARY KEY ("rate_date", "base_currency", "quote_currency");


--
-- Name: money_import_batch_brand_resolutions money_import_batch_brand_resolutions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_brand_resolutions"
    ADD CONSTRAINT "money_import_batch_brand_resolutions_pkey" PRIMARY KEY ("id");


--
-- Name: money_import_batch_rows money_import_batch_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_rows"
    ADD CONSTRAINT "money_import_batch_rows_pkey" PRIMARY KEY ("id");


--
-- Name: money_import_batches money_import_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batches"
    ADD CONSTRAINT "money_import_batches_pkey" PRIMARY KEY ("id");


--
-- Name: money_import_grants money_import_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_grants"
    ADD CONSTRAINT "money_import_grants_pkey" PRIMARY KEY ("id");


--
-- Name: money_import_grants money_import_grants_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_grants"
    ADD CONSTRAINT "money_import_grants_token_hash_key" UNIQUE ("token_hash");


--
-- Name: money_import_sessions money_import_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_sessions"
    ADD CONSTRAINT "money_import_sessions_pkey" PRIMARY KEY ("id");


--
-- Name: money_import_sessions money_import_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_sessions"
    ADD CONSTRAINT "money_import_sessions_token_hash_key" UNIQUE ("token_hash");


--
-- Name: money_line_items money_line_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_pkey" PRIMARY KEY ("id");


--
-- Name: money_mcc_canonical_category_map money_mcc_canonical_category_map_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_mcc_canonical_category_map"
    ADD CONSTRAINT "money_mcc_canonical_category_map_pkey" PRIMARY KEY ("mcc");


--
-- Name: money_transaction_brand_aliases money_transaction_brand_aliases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_brand_aliases"
    ADD CONSTRAINT "money_transaction_brand_aliases_pkey" PRIMARY KEY ("id");


--
-- Name: money_transaction_brands money_transaction_brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_brands"
    ADD CONSTRAINT "money_transaction_brands_pkey" PRIMARY KEY ("id");


--
-- Name: money_transaction_brands money_transaction_brands_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_brands"
    ADD CONSTRAINT "money_transaction_brands_slug_key" UNIQUE ("slug");


--
-- Name: money_transaction_edit_audits money_transaction_edit_audits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_edit_audits"
    ADD CONSTRAINT "money_transaction_edit_audits_pkey" PRIMARY KEY ("id");


--
-- Name: money_transactions money_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transactions"
    ADD CONSTRAINT "money_transactions_pkey" PRIMARY KEY ("id");


--
-- Name: money_transfer_self_aliases money_transfer_self_aliases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transfer_self_aliases"
    ADD CONSTRAINT "money_transfer_self_aliases_pkey" PRIMARY KEY ("id");


--
-- Name: notification_digests notification_digests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_digests"
    ADD CONSTRAINT "notification_digests_pkey" PRIMARY KEY ("id");


--
-- Name: notification_routing notification_routing_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_routing"
    ADD CONSTRAINT "notification_routing_pkey" PRIMARY KEY ("id");


--
-- Name: notification_routing notification_routing_recipient_user_id_person_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_routing"
    ADD CONSTRAINT "notification_routing_recipient_user_id_person_id_key" UNIQUE ("recipient_user_id", "person_id");


--
-- Name: observation_catalog observation_catalog_obs_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."observation_catalog"
    ADD CONSTRAINT "observation_catalog_obs_code_key" UNIQUE ("obs_code");


--
-- Name: observation_catalog observation_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."observation_catalog"
    ADD CONSTRAINT "observation_catalog_pkey" PRIMARY KEY ("id");


--
-- Name: persons persons_auth_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."persons"
    ADD CONSTRAINT "persons_auth_user_id_key" UNIQUE ("auth_user_id");


--
-- Name: persons persons_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."persons"
    ADD CONSTRAINT "persons_pkey" PRIMARY KEY ("id");


--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_endpoint_key" UNIQUE ("endpoint");


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id");


--
-- Name: record_attachments record_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_attachments"
    ADD CONSTRAINT "record_attachments_pkey" PRIMARY KEY ("id");


--
-- Name: record_extraction_issues record_extraction_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_extraction_issues"
    ADD CONSTRAINT "record_extraction_issues_pkey" PRIMARY KEY ("id");


--
-- Name: record_findings record_findings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_findings"
    ADD CONSTRAINT "record_findings_pkey" PRIMARY KEY ("id");


--
-- Name: record_observations record_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_observations"
    ADD CONSTRAINT "record_observations_pkey" PRIMARY KEY ("id");


--
-- Name: time_activity_outbox time_activity_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity_outbox"
    ADD CONSTRAINT "time_activity_outbox_pkey" PRIMARY KEY ("activity_id");


--
-- Name: time_activity time_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_pkey" PRIMARY KEY ("id");


--
-- Name: time_activity time_activity_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_seq_key" UNIQUE ("seq");


--
-- Name: time_activity time_activity_undo_of_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_undo_of_id_key" UNIQUE ("undo_of_id");


--
-- Name: time_activity time_activity_workspace_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_workspace_id_id_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_agent_grants time_agent_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_pkey" PRIMARY KEY ("grant_id");


--
-- Name: time_audit_events time_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_audit_events"
    ADD CONSTRAINT "time_audit_events_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_accounts time_calendar_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_accounts"
    ADD CONSTRAINT "time_calendar_accounts_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_accounts time_calendar_accounts_workspace_id_member_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_accounts"
    ADD CONSTRAINT "time_calendar_accounts_workspace_id_member_id_id_key" UNIQUE ("workspace_id", "member_id", "id");


--
-- Name: time_calendar_accounts time_calendar_accounts_workspace_id_provider_provider_accou_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_accounts"
    ADD CONSTRAINT "time_calendar_accounts_workspace_id_provider_provider_accou_key" UNIQUE ("workspace_id", "provider", "provider_account_id");


--
-- Name: time_calendar_calendars time_calendar_calendars_account_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_calendars"
    ADD CONSTRAINT "time_calendar_calendars_account_id_id_key" UNIQUE ("account_id", "id");


--
-- Name: time_calendar_calendars time_calendar_calendars_account_id_provider_calendar_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_calendars"
    ADD CONSTRAINT "time_calendar_calendars_account_id_provider_calendar_id_key" UNIQUE ("account_id", "provider_calendar_id");


--
-- Name: time_calendar_calendars time_calendar_calendars_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_calendars"
    ADD CONSTRAINT "time_calendar_calendars_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_calendars time_calendar_calendars_workspace_id_member_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_calendars"
    ADD CONSTRAINT "time_calendar_calendars_workspace_id_member_id_id_key" UNIQUE ("workspace_id", "member_id", "id");


--
-- Name: time_calendar_channels time_calendar_channels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_channels"
    ADD CONSTRAINT "time_calendar_channels_pkey" PRIMARY KEY ("channel_id");


--
-- Name: time_calendar_credentials time_calendar_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_credentials"
    ADD CONSTRAINT "time_calendar_credentials_pkey" PRIMARY KEY ("account_id");


--
-- Name: time_calendar_events time_calendar_events_calendar_id_provider_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_events"
    ADD CONSTRAINT "time_calendar_events_calendar_id_provider_event_id_key" UNIQUE ("calendar_id", "provider_event_id");


--
-- Name: time_calendar_events time_calendar_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_events"
    ADD CONSTRAINT "time_calendar_events_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_ignored time_calendar_ignored_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_ignored"
    ADD CONSTRAINT "time_calendar_ignored_pkey" PRIMARY KEY ("calendar_id", "scope", "provider_event_id");


--
-- Name: time_calendar_links time_calendar_links_calendar_id_provider_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_links"
    ADD CONSTRAINT "time_calendar_links_calendar_id_provider_event_id_key" UNIQUE ("calendar_id", "provider_event_id");


--
-- Name: time_calendar_links time_calendar_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_links"
    ADD CONSTRAINT "time_calendar_links_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_links time_calendar_links_plan_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_links"
    ADD CONSTRAINT "time_calendar_links_plan_id_key" UNIQUE ("plan_id");


--
-- Name: time_calendar_oauth_states time_calendar_oauth_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_oauth_states"
    ADD CONSTRAINT "time_calendar_oauth_states_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_oauth_states time_calendar_oauth_states_state_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_oauth_states"
    ADD CONSTRAINT "time_calendar_oauth_states_state_hash_key" UNIQUE ("state_hash");


--
-- Name: time_calendar_outbox time_calendar_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_outbox"
    ADD CONSTRAINT "time_calendar_outbox_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_pending_deletions time_calendar_pending_deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_pending_deletions"
    ADD CONSTRAINT "time_calendar_pending_deletions_pkey" PRIMARY KEY ("calendar_id", "provider_event_id");


--
-- Name: time_calendar_range_requests time_calendar_range_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_range_requests"
    ADD CONSTRAINT "time_calendar_range_requests_pkey" PRIMARY KEY ("id");


--
-- Name: time_calendar_sync_log time_calendar_sync_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_sync_log"
    ADD CONSTRAINT "time_calendar_sync_log_pkey" PRIMARY KEY ("id");


--
-- Name: time_directions time_catalog_directions_project_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_catalog_directions_project_key" UNIQUE ("workspace_id", "project_id", "id");


--
-- Name: time_directions time_catalog_directions_workspace_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_catalog_directions_workspace_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_projects time_catalog_projects_workspace_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_catalog_projects_workspace_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_weekly_goals time_catalog_weekly_goals_workspace_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_catalog_weekly_goals_workspace_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_directions time_directions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_directions_pkey" PRIMARY KEY ("id");


--
-- Name: time_draft_apply_contexts time_draft_apply_contexts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_apply_contexts"
    ADD CONSTRAINT "time_draft_apply_contexts_pkey" PRIMARY KEY ("transaction_id");


--
-- Name: time_draft_client_requests time_draft_client_request_scope; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_client_requests"
    ADD CONSTRAINT "time_draft_client_request_scope" UNIQUE NULLS NOT DISTINCT ("agent_member_id", "consented_team_id", "client_token");


--
-- Name: time_draft_client_requests time_draft_client_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_client_requests"
    ADD CONSTRAINT "time_draft_client_requests_pkey" PRIMARY KEY ("draft_id");


--
-- Name: time_draft_op_types time_draft_op_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_op_types"
    ADD CONSTRAINT "time_draft_op_types_pkey" PRIMARY KEY ("op_type");


--
-- Name: time_draft_ops time_draft_ops_draft_id_op_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_draft_id_op_key_key" UNIQUE ("draft_id", "op_key");


--
-- Name: time_draft_ops time_draft_ops_draft_id_seq_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_draft_id_seq_key" UNIQUE ("draft_id", "seq");


--
-- Name: time_draft_ops time_draft_ops_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_pkey" PRIMARY KEY ("id");


--
-- Name: time_drafts time_drafts_apply_group_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_apply_group_id_key" UNIQUE ("apply_group_id");


--
-- Name: time_drafts time_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_pkey" PRIMARY KEY ("id");


--
-- Name: time_drafts time_drafts_workspace_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_workspace_id_id_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_event_types time_event_types_code_entity_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_event_types"
    ADD CONSTRAINT "time_event_types_code_entity_type_key" UNIQUE ("code", "entity_type");


--
-- Name: time_event_types time_event_types_i18n_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_event_types"
    ADD CONSTRAINT "time_event_types_i18n_key_key" UNIQUE ("i18n_key");


--
-- Name: time_event_types time_event_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_event_types"
    ADD CONSTRAINT "time_event_types_pkey" PRIMARY KEY ("code");


--
-- Name: time_focus_events time_focus_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_focus_events"
    ADD CONSTRAINT "time_focus_events_pkey" PRIMARY KEY ("id");


--
-- Name: time_goal_directions time_goal_directions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_directions"
    ADD CONSTRAINT "time_goal_directions_pkey" PRIMARY KEY ("goal_id", "direction_id");


--
-- Name: time_goal_tasks time_goal_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_tasks"
    ADD CONSTRAINT "time_goal_tasks_pkey" PRIMARY KEY ("goal_id", "task_id");


--
-- Name: time_goal_work_snapshots time_goal_work_snapshots_goal_id_member_id_team_id_task_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_work_snapshots"
    ADD CONSTRAINT "time_goal_work_snapshots_goal_id_member_id_team_id_task_id_key" UNIQUE NULLS NOT DISTINCT ("goal_id", "member_id", "team_id", "task_id");


--
-- Name: time_labels time_labels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_pkey" PRIMARY KEY ("id");


--
-- Name: time_labels time_labels_workspace_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_workspace_id_id_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_live_updates time_live_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_live_updates"
    ADD CONSTRAINT "time_live_updates_pkey" PRIMARY KEY ("id");


--
-- Name: time_live_updates time_live_updates_workspace_id_scope_id_feature_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_live_updates"
    ADD CONSTRAINT "time_live_updates_workspace_id_scope_id_feature_key" UNIQUE ("workspace_id", "scope_id", "feature");


--
-- Name: time_member_settings time_member_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_member_settings"
    ADD CONSTRAINT "time_member_settings_pkey" PRIMARY KEY ("member_id");


--
-- Name: time_members time_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_pkey" PRIMARY KEY ("id");


--
-- Name: time_members time_members_workspace_id_agent_client_id_sponsor_member_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_agent_client_id_sponsor_member_id_key" UNIQUE ("workspace_id", "agent_client_id", "sponsor_member_id");


--
-- Name: time_members time_members_workspace_id_auth_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_auth_user_id_key" UNIQUE ("workspace_id", "auth_user_id");


--
-- Name: time_members time_members_workspace_id_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_email_key" UNIQUE ("workspace_id", "email");


--
-- Name: time_members time_members_workspace_id_handle_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_handle_key" UNIQUE ("workspace_id", "handle");


--
-- Name: time_members time_members_workspace_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_id_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_members time_members_workspace_id_person_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_person_id_key" UNIQUE ("workspace_id", "person_id");


--
-- Name: time_notification_deliveries time_notification_deliveries_digest_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_deliveries"
    ADD CONSTRAINT "time_notification_deliveries_digest_id_key" UNIQUE ("digest_id");


--
-- Name: time_notification_deliveries time_notification_deliveries_notification_id_scheduled_at_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_deliveries"
    ADD CONSTRAINT "time_notification_deliveries_notification_id_scheduled_at_key" UNIQUE ("notification_id", "scheduled_at");


--
-- Name: time_notification_deliveries time_notification_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_deliveries"
    ADD CONSTRAINT "time_notification_deliveries_pkey" PRIMARY KEY ("id");


--
-- Name: time_notification_prefs time_notification_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_prefs"
    ADD CONSTRAINT "time_notification_prefs_pkey" PRIMARY KEY ("member_id", "category");


--
-- Name: time_notification_types time_notification_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_types"
    ADD CONSTRAINT "time_notification_types_pkey" PRIMARY KEY ("type");


--
-- Name: time_notification_types time_notification_types_type_category_entity_type_class_pri_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_types"
    ADD CONSTRAINT "time_notification_types_type_category_entity_type_class_pri_key" UNIQUE ("type", "category", "entity_type", "class", "priority");


--
-- Name: time_notifications time_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notifications"
    ADD CONSTRAINT "time_notifications_pkey" PRIMARY KEY ("id");


--
-- Name: time_notifications time_notifications_recipient_member_id_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notifications"
    ADD CONSTRAINT "time_notifications_recipient_member_id_dedupe_key_key" UNIQUE ("recipient_member_id", "dedupe_key");


--
-- Name: time_plan_create_requests time_plan_create_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plan_create_requests"
    ADD CONSTRAINT "time_plan_create_requests_pkey" PRIMARY KEY ("workspace_id", "actor_member_id", "request_id");


--
-- Name: time_planner_preferences time_planner_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_planner_preferences"
    ADD CONSTRAINT "time_planner_preferences_pkey" PRIMARY KEY ("member_id");


--
-- Name: time_plans time_plans_member_id_plan_date_sort_order_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_member_id_plan_date_sort_order_key" UNIQUE ("member_id", "plan_date", "sort_order") DEFERRABLE;


--
-- Name: time_plans time_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_pkey" PRIMARY KEY ("id");


--
-- Name: time_plans time_plans_series_date; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_series_date" UNIQUE ("series_id", "occurrence_date");


--
-- Name: time_projects time_project_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_project_number_key" UNIQUE ("workspace_id", "number");


--
-- Name: time_project_teams time_project_teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_project_teams"
    ADD CONSTRAINT "time_project_teams_pkey" PRIMARY KEY ("project_id", "team_id");


--
-- Name: time_project_teams time_project_teams_workspace_id_project_id_team_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_project_teams"
    ADD CONSTRAINT "time_project_teams_workspace_id_project_id_team_id_key" UNIQUE ("workspace_id", "project_id", "team_id");


--
-- Name: time_projects time_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_projects_pkey" PRIMARY KEY ("id");


--
-- Name: time_recurrence_exceptions time_recurrence_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_exceptions"
    ADD CONSTRAINT "time_recurrence_exceptions_pkey" PRIMARY KEY ("series_id", "occurrence_date");


--
-- Name: time_recurrence_requests time_recurrence_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_requests"
    ADD CONSTRAINT "time_recurrence_requests_pkey" PRIMARY KEY ("workspace_id", "member_id", "request_id");


--
-- Name: time_recurrence_series time_recurrence_series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_pkey" PRIMARY KEY ("id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_id_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_strategy_counters time_strategy_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_strategy_counters"
    ADD CONSTRAINT "time_strategy_counters_pkey" PRIMARY KEY ("workspace_id");


--
-- Name: time_strategy_settings time_strategy_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_strategy_settings"
    ADD CONSTRAINT "time_strategy_settings_pkey" PRIMARY KEY ("workspace_id");


--
-- Name: time_task_activity_contexts time_task_activity_contexts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_activity_contexts"
    ADD CONSTRAINT "time_task_activity_contexts_pkey" PRIMARY KEY ("task_id");


--
-- Name: time_task_batch_entries time_task_batch_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_entries"
    ADD CONSTRAINT "time_task_batch_entries_pkey" PRIMARY KEY ("batch_id", "task_id");


--
-- Name: time_task_batch_families time_task_batch_families_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_families"
    ADD CONSTRAINT "time_task_batch_families_pkey" PRIMARY KEY ("batch_id", "root_task_id");


--
-- Name: time_task_batch_labels time_task_batch_labels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_labels"
    ADD CONSTRAINT "time_task_batch_labels_pkey" PRIMARY KEY ("batch_id", "label_id");


--
-- Name: time_task_batch_project_links time_task_batch_project_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_project_links"
    ADD CONSTRAINT "time_task_batch_project_links_pkey" PRIMARY KEY ("batch_id", "project_id", "team_id");


--
-- Name: time_task_batches time_task_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batches"
    ADD CONSTRAINT "time_task_batches_pkey" PRIMARY KEY ("id");


--
-- Name: time_task_batches time_task_batches_undo_group_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batches"
    ADD CONSTRAINT "time_task_batches_undo_group_id_key" UNIQUE ("undo_group_id");


--
-- Name: time_task_completion_entries time_task_completion_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completion_entries"
    ADD CONSTRAINT "time_task_completion_entries_pkey" PRIMARY KEY ("completion_id", "task_id");


--
-- Name: time_task_completions time_task_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completions"
    ADD CONSTRAINT "time_task_completions_pkey" PRIMARY KEY ("id");


--
-- Name: time_task_completions time_task_completions_undo_group_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completions"
    ADD CONSTRAINT "time_task_completions_undo_group_id_key" UNIQUE ("undo_group_id");


--
-- Name: time_task_create_requests time_task_create_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_create_requests"
    ADD CONSTRAINT "time_task_create_requests_pkey" PRIMARY KEY ("workspace_id", "creator_member_id", "request_id");


--
-- Name: time_task_duplicate_resets time_task_duplicate_resets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_duplicate_resets"
    ADD CONSTRAINT "time_task_duplicate_resets_pkey" PRIMARY KEY ("task_id");


--
-- Name: time_task_identifiers time_task_identifiers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_identifiers"
    ADD CONSTRAINT "time_task_identifiers_pkey" PRIMARY KEY ("team_id", "number");


--
-- Name: time_task_identifiers time_task_identifiers_workspace_id_identifier_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_identifiers"
    ADD CONSTRAINT "time_task_identifiers_workspace_id_identifier_key" UNIQUE ("workspace_id", "identifier");


--
-- Name: time_task_label_detachments time_task_label_detachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_label_detachments"
    ADD CONSTRAINT "time_task_label_detachments_pkey" PRIMARY KEY ("task_id");


--
-- Name: time_task_labels time_task_labels_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_labels"
    ADD CONSTRAINT "time_task_labels_pkey" PRIMARY KEY ("task_id", "label_id");


--
-- Name: time_task_labels time_task_labels_task_id_parent_label_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_labels"
    ADD CONSTRAINT "time_task_labels_task_id_parent_label_id_key" UNIQUE ("task_id", "parent_label_id");


--
-- Name: time_task_relation_locks time_task_relation_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relation_locks"
    ADD CONSTRAINT "time_task_relation_locks_pkey" PRIMARY KEY ("workspace_id");


--
-- Name: time_task_relations time_task_relations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relations"
    ADD CONSTRAINT "time_task_relations_pkey" PRIMARY KEY ("id");


--
-- Name: time_task_relations time_task_relations_task_id_related_task_id_type_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relations"
    ADD CONSTRAINT "time_task_relations_task_id_related_task_id_type_key" UNIQUE ("task_id", "related_task_id", "type");


--
-- Name: time_tasks time_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_pkey" PRIMARY KEY ("id");


--
-- Name: time_tasks time_tasks_team_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_team_key" UNIQUE ("workspace_id", "team_id", "id");


--
-- Name: time_tasks time_tasks_team_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_team_number_key" UNIQUE ("team_id", "number");


--
-- Name: time_tasks time_tasks_workspace_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_workspace_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_team_key_history time_team_key_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_key_history"
    ADD CONSTRAINT "time_team_key_history_pkey" PRIMARY KEY ("workspace_id", "key");


--
-- Name: time_team_members time_team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_members"
    ADD CONSTRAINT "time_team_members_pkey" PRIMARY KEY ("team_id", "member_id");


--
-- Name: time_teams time_teams_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_pkey" PRIMARY KEY ("id");


--
-- Name: time_teams time_teams_workspace_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_workspace_id_id_key" UNIQUE ("workspace_id", "id");


--
-- Name: time_teams time_teams_workspace_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_workspace_id_key_key" UNIQUE ("workspace_id", "key");


--
-- Name: time_timer_state time_timer_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_timer_state"
    ADD CONSTRAINT "time_timer_state_pkey" PRIMARY KEY ("member_id");


--
-- Name: time_tracking_requests time_tracking_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tracking_requests"
    ADD CONSTRAINT "time_tracking_requests_pkey" PRIMARY KEY ("workspace_id", "member_id", "domain", "request_id");


--
-- Name: time_weekly_goals time_weekly_goals_continued_from_goal_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_weekly_goals_continued_from_goal_id_key" UNIQUE ("continued_from_goal_id");


--
-- Name: time_weekly_goals time_weekly_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_weekly_goals_pkey" PRIMARY KEY ("id");


--
-- Name: time_work_intervals time_work_intervals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_intervals"
    ADD CONSTRAINT "time_work_intervals_pkey" PRIMARY KEY ("id");


--
-- Name: time_work_intervals time_work_no_overlap; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_intervals"
    ADD CONSTRAINT "time_work_no_overlap" EXCLUDE USING "gist" ("member_id" WITH =, "tstzrange"("start_at", "end_at", '[)'::"text") WITH &&, COALESCE("parallel_group_id", "id") WITH <>) WHERE ((("deleted_at" IS NULL) AND ("source" <> 'from_plan'::"text")));


--
-- Name: time_work_sessions time_work_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_pkey" PRIMARY KEY ("id");


--
-- Name: time_work_sessions time_work_sessions_workspace_id_member_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_workspace_id_member_id_id_key" UNIQUE ("workspace_id", "member_id", "id");


--
-- Name: time_workflow_states time_workflow_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workflow_states"
    ADD CONSTRAINT "time_workflow_states_pkey" PRIMARY KEY ("id");


--
-- Name: time_workflow_states time_workflow_states_team_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workflow_states"
    ADD CONSTRAINT "time_workflow_states_team_id_name_key" UNIQUE ("team_id", "name");


--
-- Name: time_workflow_states time_workflow_states_workspace_id_team_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workflow_states"
    ADD CONSTRAINT "time_workflow_states_workspace_id_team_id_id_key" UNIQUE ("workspace_id", "team_id", "id");


--
-- Name: time_workspaces time_workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workspaces"
    ADD CONSTRAINT "time_workspaces_pkey" PRIMARY KEY ("id");


--
-- Name: time_workspaces time_workspaces_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workspaces"
    ADD CONSTRAINT "time_workspaces_slug_key" UNIQUE ("slug");


--
-- Name: user_preferences user_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_preferences"
    ADD CONSTRAINT "user_preferences_pkey" PRIMARY KEY ("auth_user_id");


--
-- Name: idx_allowed_users_auth_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_allowed_users_auth_user_id" ON "public"."allowed_users" USING "btree" ("auth_user_id");


--
-- Name: idx_allowed_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_allowed_users_email" ON "public"."allowed_users" USING "btree" ("email");


--
-- Name: idx_body_site_catalog_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_body_site_catalog_code" ON "public"."body_site_catalog" USING "btree" ("site_code");


--
-- Name: idx_body_site_catalog_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_body_site_catalog_parent" ON "public"."body_site_catalog" USING "btree" ("parent_site_code");


--
-- Name: idx_body_site_catalog_synonyms_en; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_body_site_catalog_synonyms_en" ON "public"."body_site_catalog" USING "gin" ("synonyms_en");


--
-- Name: idx_body_site_catalog_synonyms_ru; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_body_site_catalog_synonyms_ru" ON "public"."body_site_catalog" USING "gin" ("synonyms_ru");


--
-- Name: idx_checkup_completions_checkup_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_completions_checkup_item_id" ON "public"."checkup_completions" USING "btree" ("checkup_item_id");


--
-- Name: idx_checkup_completions_done_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_completions_done_at" ON "public"."checkup_completions" USING "btree" ("done_at");


--
-- Name: idx_checkup_items_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_items_category" ON "public"."checkup_items" USING "btree" ("category");


--
-- Name: idx_checkup_items_next_due_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_items_next_due_at" ON "public"."checkup_items" USING "btree" ("next_due_at");


--
-- Name: idx_checkup_items_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_items_person_id" ON "public"."checkup_items" USING "btree" ("person_id");


--
-- Name: idx_checkup_items_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_items_status" ON "public"."checkup_items" USING "btree" ("status");


--
-- Name: idx_checkup_items_why_links; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_checkup_items_why_links" ON "public"."checkup_items" USING "gin" ("why_links" "jsonb_path_ops");


--
-- Name: idx_condition_records_condition_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_condition_records_condition_id" ON "public"."condition_records" USING "btree" ("condition_id");


--
-- Name: idx_condition_records_proposals; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_condition_records_proposals" ON "public"."condition_records" USING "btree" ("record_id") WHERE ("condition_id" IS NULL);


--
-- Name: idx_condition_records_record_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_condition_records_record_id" ON "public"."condition_records" USING "btree" ("record_id");


--
-- Name: idx_condition_records_supporting_obs_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_condition_records_supporting_obs_code" ON "public"."condition_records" USING "btree" ("supporting_obs_code") WHERE ("supporting_obs_code" IS NOT NULL);


--
-- Name: idx_condition_records_unique_proposal; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_condition_records_unique_proposal" ON "public"."condition_records" USING "btree" ("record_id", "lower"("btrim"("proposed_name"))) WHERE ("condition_id" IS NULL);


--
-- Name: idx_conditions_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_conditions_code" ON "public"."conditions" USING "btree" ("code") WHERE ("code" IS NOT NULL);


--
-- Name: idx_conditions_current_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_conditions_current_status" ON "public"."conditions" USING "btree" ("current_status");


--
-- Name: idx_conditions_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_conditions_deleted_at" ON "public"."conditions" USING "btree" ("deleted_at") WHERE ("deleted_at" IS NULL);


--
-- Name: idx_conditions_name_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_conditions_name_lower" ON "public"."conditions" USING "btree" ("lower"("name"));


--
-- Name: idx_conditions_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_conditions_person_id" ON "public"."conditions" USING "btree" ("person_id");


--
-- Name: idx_finding_type_catalog_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_finding_type_catalog_code" ON "public"."finding_type_catalog" USING "btree" ("finding_code");


--
-- Name: idx_finding_type_catalog_synonyms_en; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_finding_type_catalog_synonyms_en" ON "public"."finding_type_catalog" USING "gin" ("synonyms_en");


--
-- Name: idx_finding_type_catalog_synonyms_ru; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_finding_type_catalog_synonyms_ru" ON "public"."finding_type_catalog" USING "gin" ("synonyms_ru");


--
-- Name: idx_mcp_oauth_authorization_codes_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_mcp_oauth_authorization_codes_expires_at" ON "public"."mcp_oauth_authorization_codes" USING "btree" ("expires_at");


--
-- Name: idx_mcp_oauth_grants_access_token_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_mcp_oauth_grants_access_token_expires_at" ON "public"."mcp_oauth_grants" USING "btree" ("access_token_expires_at");


--
-- Name: idx_mcp_oauth_grants_active_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_mcp_oauth_grants_active_client" ON "public"."mcp_oauth_grants" USING "btree" ("client_id") WHERE ("revoked_at" IS NULL);


--
-- Name: idx_mcp_oauth_grants_auth_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_mcp_oauth_grants_auth_user_id" ON "public"."mcp_oauth_grants" USING "btree" ("auth_user_id");


--
-- Name: idx_measurement_catalog_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_measurement_catalog_category" ON "public"."measurement_catalog" USING "btree" ("category", "sort_order");


--
-- Name: idx_measurement_catalog_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_measurement_catalog_code" ON "public"."measurement_catalog" USING "btree" ("code");


--
-- Name: idx_measurements_catalog_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_measurements_catalog_id" ON "public"."measurements" USING "btree" ("catalog_id");


--
-- Name: idx_measurements_measured_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_measurements_measured_at" ON "public"."measurements" USING "btree" ("measured_at" DESC);


--
-- Name: idx_measurements_person_catalog; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_measurements_person_catalog" ON "public"."measurements" USING "btree" ("person_id", "catalog_id", "measured_at" DESC);


--
-- Name: idx_measurements_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_measurements_person_id" ON "public"."measurements" USING "btree" ("person_id");


--
-- Name: idx_med_dose_events_actual_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_dose_events_actual_at" ON "public"."med_dose_events" USING "btree" ("actual_at");


--
-- Name: idx_med_dose_events_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_dose_events_deleted_at" ON "public"."med_dose_events" USING "btree" ("regimen_id") WHERE ("deleted_at" IS NULL);


--
-- Name: idx_med_dose_events_person_actual; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_dose_events_person_actual" ON "public"."med_dose_events" USING "btree" ("person_id", "actual_at");


--
-- Name: idx_med_dose_events_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_dose_events_person_id" ON "public"."med_dose_events" USING "btree" ("person_id");


--
-- Name: idx_med_dose_events_regimen_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_dose_events_regimen_id" ON "public"."med_dose_events" USING "btree" ("regimen_id");


--
-- Name: idx_med_dose_events_regimen_scheduled_minute; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_med_dose_events_regimen_scheduled_minute" ON "public"."med_dose_events" USING "btree" ("regimen_id", "date_trunc"('minute'::"text", ("scheduled_at" AT TIME ZONE 'UTC'::"text"))) WHERE ("status" = ANY (ARRAY['scheduled'::"public"."med_dose_event_status", 'sent'::"public"."med_dose_event_status"]));


--
-- Name: idx_med_dose_events_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_dose_events_status" ON "public"."med_dose_events" USING "btree" ("status");


--
-- Name: idx_med_inventory_transactions_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_inventory_transactions_created_at" ON "public"."med_inventory_transactions" USING "btree" ("created_at");


--
-- Name: idx_med_inventory_transactions_event_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_inventory_transactions_event_id" ON "public"."med_inventory_transactions" USING "btree" ("event_id");


--
-- Name: idx_med_inventory_transactions_regimen_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_inventory_transactions_regimen_id" ON "public"."med_inventory_transactions" USING "btree" ("regimen_id");


--
-- Name: idx_med_regimens_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_regimens_deleted_at" ON "public"."med_regimens" USING "btree" ("person_id") WHERE ("deleted_at" IS NULL);


--
-- Name: idx_med_regimens_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_regimens_person_id" ON "public"."med_regimens" USING "btree" ("person_id");


--
-- Name: idx_med_regimens_schedule; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_regimens_schedule" ON "public"."med_regimens" USING "gin" ("schedule" "jsonb_path_ops");


--
-- Name: idx_med_regimens_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_med_regimens_status" ON "public"."med_regimens" USING "btree" ("status");


--
-- Name: idx_medical_records_created_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_created_by" ON "public"."medical_records" USING "btree" ("created_by_user_id");


--
-- Name: idx_medical_records_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_person_id" ON "public"."medical_records" USING "btree" ("person_id");


--
-- Name: idx_medical_records_processing_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_processing_run_id" ON "public"."medical_records" USING "btree" ("processing_run_id") WHERE ("processing_run_id" IS NOT NULL);


--
-- Name: idx_medical_records_record_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_record_date" ON "public"."medical_records" USING "btree" ("record_date");


--
-- Name: idx_medical_records_record_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_record_type" ON "public"."medical_records" USING "btree" ("record_type");


--
-- Name: idx_medical_records_search; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_search" ON "public"."medical_records" USING "gin" ("search_vector");


--
-- Name: idx_medical_records_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medical_records_status" ON "public"."medical_records" USING "btree" ("status");


--
-- Name: idx_medication_refill_snoozes_recipient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medication_refill_snoozes_recipient" ON "public"."medication_refill_snoozes" USING "btree" ("recipient_user_id");


--
-- Name: idx_medication_refill_snoozes_regimen; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_medication_refill_snoozes_regimen" ON "public"."medication_refill_snoozes" USING "btree" ("regimen_id");


--
-- Name: idx_money_accounts_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_accounts_is_active" ON "public"."money_accounts" USING "btree" ("is_active");


--
-- Name: idx_money_accounts_owner_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_accounts_owner_person_id" ON "public"."money_accounts" USING "btree" ("owner_person_id");


--
-- Name: idx_money_budget_targets_category_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_budget_targets_category_month" ON "public"."money_budget_targets" USING "btree" ("category_id", "month_start");


--
-- Name: idx_money_budget_targets_person_category_month; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_budget_targets_person_category_month" ON "public"."money_budget_targets" USING "btree" ("person_id", "category_id", "month_start");


--
-- Name: idx_money_budget_targets_person_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_budget_targets_person_month" ON "public"."money_budget_targets" USING "btree" ("person_id", "month_start");


--
-- Name: idx_money_cards_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_cards_account_id" ON "public"."money_cards" USING "btree" ("account_id");


--
-- Name: idx_money_cards_account_last4; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_cards_account_last4" ON "public"."money_cards" USING "btree" ("account_id", "last4");


--
-- Name: idx_money_categories_canonical_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_categories_canonical_category_id" ON "public"."money_categories" USING "btree" ("canonical_category_id");


--
-- Name: idx_money_categories_depth; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_categories_depth" ON "public"."money_categories" USING "btree" ("depth");


--
-- Name: idx_money_categories_kind_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_categories_kind_sort_order" ON "public"."money_categories" USING "btree" ("category_kind", "sort_order", "name_en");


--
-- Name: idx_money_categories_parent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_categories_parent_id" ON "public"."money_categories" USING "btree" ("parent_id");


--
-- Name: idx_money_categories_system_key_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_categories_system_key_unique" ON "public"."money_categories" USING "btree" ("system_key") WHERE ("system_key" IS NOT NULL);


--
-- Name: idx_money_category_rule_run_steps_run_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_category_rule_run_steps_run_sort_order" ON "public"."money_category_rule_run_steps" USING "btree" ("rule_run_id", "sort_order", "created_at", "id");


--
-- Name: idx_money_category_rule_runs_line_item_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_category_rule_runs_line_item_created_at" ON "public"."money_category_rule_runs" USING "btree" ("line_item_id", "created_at" DESC);


--
-- Name: idx_money_category_rule_runs_person_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_category_rule_runs_person_created_at" ON "public"."money_category_rule_runs" USING "btree" ("person_id", "created_at" DESC);


--
-- Name: idx_money_category_rules_person_enabled; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_category_rules_person_enabled" ON "public"."money_category_rules" USING "btree" ("person_id", "enabled", "sort_order");


--
-- Name: idx_money_category_rules_person_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_category_rules_person_sort_order" ON "public"."money_category_rules" USING "btree" ("person_id", "sort_order");


--
-- Name: idx_money_fx_rates_pair_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_fx_rates_pair_date" ON "public"."money_fx_rates" USING "btree" ("base_currency", "quote_currency", "rate_date" DESC);


--
-- Name: idx_money_import_batch_brand_resolutions_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batch_brand_resolutions_batch_id" ON "public"."money_import_batch_brand_resolutions" USING "btree" ("batch_id");


--
-- Name: idx_money_import_batch_brand_resolutions_batch_source_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_import_batch_brand_resolutions_batch_source_key" ON "public"."money_import_batch_brand_resolutions" USING "btree" ("batch_id", "source", "source_key");


--
-- Name: idx_money_import_batch_rows_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batch_rows_batch_id" ON "public"."money_import_batch_rows" USING "btree" ("batch_id");


--
-- Name: idx_money_import_batch_rows_batch_receipt_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batch_rows_batch_receipt_status" ON "public"."money_import_batch_rows" USING "btree" ("batch_id", "receipt_enrichment_status");


--
-- Name: idx_money_import_batch_rows_ordering; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batch_rows_ordering" ON "public"."money_import_batch_rows" USING "btree" ("batch_id", "source_row_index", "source_line_index", "created_at");


--
-- Name: idx_money_import_batch_rows_parent_row_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batch_rows_parent_row_id" ON "public"."money_import_batch_rows" USING "btree" ("parent_row_id");


--
-- Name: idx_money_import_batches_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batches_created_at" ON "public"."money_import_batches" USING "btree" ("created_at");


--
-- Name: idx_money_import_batches_payer_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batches_payer_person_id" ON "public"."money_import_batches" USING "btree" ("payer_person_id");


--
-- Name: idx_money_import_batches_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batches_session_id" ON "public"."money_import_batches" USING "btree" ("session_id");


--
-- Name: idx_money_import_batches_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_batches_status" ON "public"."money_import_batches" USING "btree" ("status");


--
-- Name: idx_money_import_grants_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_grants_person_id" ON "public"."money_import_grants" USING "btree" ("person_id");


--
-- Name: idx_money_import_sessions_created_by_auth_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_sessions_created_by_auth_user_id" ON "public"."money_import_sessions" USING "btree" ("created_by_auth_user_id");


--
-- Name: idx_money_import_sessions_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_sessions_expires_at" ON "public"."money_import_sessions" USING "btree" ("expires_at");


--
-- Name: idx_money_import_sessions_grant_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_sessions_grant_id" ON "public"."money_import_sessions" USING "btree" ("grant_id");


--
-- Name: idx_money_import_sessions_payer_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_import_sessions_payer_person_id" ON "public"."money_import_sessions" USING "btree" ("payer_person_id");


--
-- Name: idx_money_line_items_beneficiary_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_line_items_beneficiary_person_id" ON "public"."money_line_items" USING "btree" ("beneficiary_person_id");


--
-- Name: idx_money_line_items_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_line_items_category_id" ON "public"."money_line_items" USING "btree" ("category_id");


--
-- Name: idx_money_line_items_placeholder; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_line_items_placeholder" ON "public"."money_line_items" USING "btree" ("transaction_id") WHERE "is_placeholder";


--
-- Name: idx_money_line_items_transaction_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_line_items_transaction_id" ON "public"."money_line_items" USING "btree" ("transaction_id");


--
-- Name: idx_money_line_items_tx_import_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_line_items_tx_import_hash" ON "public"."money_line_items" USING "btree" ("transaction_id", "import_hash") WHERE ("import_hash" IS NOT NULL);


--
-- Name: idx_money_transaction_brand_aliases_brand_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transaction_brand_aliases_brand_id" ON "public"."money_transaction_brand_aliases" USING "btree" ("brand_id");


--
-- Name: idx_money_transaction_brand_aliases_source_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_transaction_brand_aliases_source_key" ON "public"."money_transaction_brand_aliases" USING "btree" ("source", "source_key");


--
-- Name: idx_money_transaction_edit_audits_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transaction_edit_audits_entity" ON "public"."money_transaction_edit_audits" USING "btree" ("entity_kind", "entity_id", "created_at" DESC);


--
-- Name: idx_money_transaction_edit_audits_transaction_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transaction_edit_audits_transaction_created_at" ON "public"."money_transaction_edit_audits" USING "btree" ("transaction_id", "created_at" DESC);


--
-- Name: idx_money_transactions_account_posted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_account_posted_at" ON "public"."money_transactions" USING "btree" ("account_id", "posted_at");


--
-- Name: idx_money_transactions_brand_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_brand_id" ON "public"."money_transactions" USING "btree" ("brand_id");


--
-- Name: idx_money_transactions_card_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_card_id" ON "public"."money_transactions" USING "btree" ("card_id");


--
-- Name: idx_money_transactions_dedupe_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_transactions_dedupe_hash" ON "public"."money_transactions" USING "btree" ("dedupe_hash");


--
-- Name: idx_money_transactions_payer_feed_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_payer_feed_order" ON "public"."money_transactions" USING "btree" ("payer_person_id", "posted_at" DESC, "created_at" DESC, "id" DESC);


--
-- Name: idx_money_transactions_payer_posted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_payer_posted_at" ON "public"."money_transactions" USING "btree" ("payer_person_id", "posted_at");


--
-- Name: idx_money_transactions_payer_receipt_status_source_posted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_payer_receipt_status_source_posted_at" ON "public"."money_transactions" USING "btree" ("payer_person_id", "receipt_enrichment_status", "source", "posted_at");


--
-- Name: idx_money_transactions_posted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transactions_posted_at" ON "public"."money_transactions" USING "btree" ("posted_at");


--
-- Name: idx_money_transactions_source_external_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_transactions_source_external_id" ON "public"."money_transactions" USING "btree" ("source", "external_id") WHERE ("external_id" IS NOT NULL);


--
-- Name: idx_money_transfer_self_aliases_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_money_transfer_self_aliases_person_id" ON "public"."money_transfer_self_aliases" USING "btree" ("person_id");


--
-- Name: idx_money_transfer_self_aliases_person_normalized; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "idx_money_transfer_self_aliases_person_normalized" ON "public"."money_transfer_self_aliases" USING "btree" ("person_id", "normalized_alias");


--
-- Name: idx_notification_digests_auth_person_type_scheduled; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_digests_auth_person_type_scheduled" ON "public"."notification_digests" USING "btree" ("auth_user_id", "person_id", "type", "scheduled_at");


--
-- Name: idx_notification_digests_auth_user_type_scheduled; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_digests_auth_user_type_scheduled" ON "public"."notification_digests" USING "btree" ("auth_user_id", "type", "scheduled_at");


--
-- Name: idx_notification_digests_scheduled_sent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_digests_scheduled_sent" ON "public"."notification_digests" USING "btree" ("scheduled_at", "sent_at");


--
-- Name: idx_notification_digests_sent_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_digests_sent_at" ON "public"."notification_digests" USING "btree" ("sent_at") WHERE ("sent_at" IS NULL);


--
-- Name: idx_notification_digests_window_unsent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_digests_window_unsent" ON "public"."notification_digests" USING "btree" ("auth_user_id", "type") WHERE (("sent_at" IS NULL) AND ("window_start" IS NOT NULL) AND ("window_end" IS NOT NULL));


--
-- Name: idx_notification_routing_person; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_routing_person" ON "public"."notification_routing" USING "btree" ("person_id");


--
-- Name: idx_notification_routing_recipient; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_notification_routing_recipient" ON "public"."notification_routing" USING "btree" ("recipient_user_id");


--
-- Name: idx_observation_catalog_obs_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_observation_catalog_obs_code" ON "public"."observation_catalog" USING "btree" ("obs_code");


--
-- Name: idx_observation_catalog_synonyms_en; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_observation_catalog_synonyms_en" ON "public"."observation_catalog" USING "gin" ("synonyms_en");


--
-- Name: idx_observation_catalog_synonyms_ru; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_observation_catalog_synonyms_ru" ON "public"."observation_catalog" USING "gin" ("synonyms_ru");


--
-- Name: idx_persons_auth_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_persons_auth_user_id" ON "public"."persons" USING "btree" ("auth_user_id");


--
-- Name: idx_persons_kind; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_persons_kind" ON "public"."persons" USING "btree" ("kind");


--
-- Name: idx_push_subscriptions_auth_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_push_subscriptions_auth_user_id" ON "public"."push_subscriptions" USING "btree" ("auth_user_id");


--
-- Name: idx_record_attachments_content_sha256; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_attachments_content_sha256" ON "public"."record_attachments" USING "btree" ("content_sha256") WHERE ("content_sha256" IS NOT NULL);


--
-- Name: idx_record_attachments_record_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_attachments_record_id" ON "public"."record_attachments" USING "btree" ("record_id");


--
-- Name: idx_record_attachments_sort_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_attachments_sort_order" ON "public"."record_attachments" USING "btree" ("record_id", "sort_order");


--
-- Name: idx_record_extraction_issues_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_extraction_issues_record" ON "public"."record_extraction_issues" USING "btree" ("record_id");


--
-- Name: idx_record_findings_body_site_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_body_site_id" ON "public"."record_findings" USING "btree" ("body_site_id");


--
-- Name: idx_record_findings_finding_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_finding_code" ON "public"."record_findings" USING "btree" ("finding_code");


--
-- Name: idx_record_findings_finding_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_finding_date" ON "public"."record_findings" USING "btree" ("finding_date");


--
-- Name: idx_record_findings_finding_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_finding_type_id" ON "public"."record_findings" USING "btree" ("finding_type_id");


--
-- Name: idx_record_findings_person_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_person_id" ON "public"."record_findings" USING "btree" ("person_id");


--
-- Name: idx_record_findings_record_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_record_id" ON "public"."record_findings" USING "btree" ("record_id");


--
-- Name: idx_record_findings_resolution_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_resolution_status" ON "public"."record_findings" USING "btree" ("resolution_status");


--
-- Name: idx_record_findings_severity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_severity" ON "public"."record_findings" USING "btree" ("severity");


--
-- Name: idx_record_findings_site_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_findings_site_code" ON "public"."record_findings" USING "btree" ("site_code");


--
-- Name: idx_record_observations_catalog_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_observations_catalog_id" ON "public"."record_observations" USING "btree" ("catalog_id");


--
-- Name: idx_record_observations_is_applied; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_observations_is_applied" ON "public"."record_observations" USING "btree" ("is_applied");


--
-- Name: idx_record_observations_obs_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_observations_obs_code" ON "public"."record_observations" USING "btree" ("obs_code");


--
-- Name: idx_record_observations_record_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_record_observations_record_id" ON "public"."record_observations" USING "btree" ("record_id");


--
-- Name: mcp_oauth_grants_rotation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "mcp_oauth_grants_rotation" ON "public"."mcp_oauth_grants" USING "btree" ("rotated_from");


--
-- Name: time_activity_group; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_activity_group" ON "public"."time_activity" USING "btree" ("group_id");


--
-- Name: time_activity_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_activity_pending" ON "public"."time_activity_outbox" USING "btree" ("enqueued_at", "activity_id") WHERE ("processed_at" IS NULL);


--
-- Name: time_actor_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_actor_feed" ON "public"."time_activity" USING "btree" ("actor_member_id", "seq" DESC);


--
-- Name: time_agent_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_agent_feed" ON "public"."time_activity" USING "btree" ("actor_kind", "seq" DESC) WHERE ("actor_kind" = 'agent'::"text");


--
-- Name: time_audit_events_by_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_audit_events_by_workspace" ON "public"."time_audit_events" USING "btree" ("workspace_id", "occurred_at" DESC);


--
-- Name: time_calendar_accounts_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_accounts_due" ON "public"."time_calendar_accounts" USING "btree" ("next_attempt_at") WHERE ("status" = ANY (ARRAY['active'::"text", 'delayed'::"text", 'error'::"text"]));


--
-- Name: time_calendar_channels_by_account; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_channels_by_account" ON "public"."time_calendar_channels" USING "btree" ("account_id", "expires_at");


--
-- Name: time_calendar_channels_current; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_calendar_channels_current" ON "public"."time_calendar_channels" USING "btree" ("account_id", "calendar_id") NULLS NOT DISTINCT WHERE ("retired_at" IS NULL);


--
-- Name: time_calendar_log_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_log_recent" ON "public"."time_calendar_sync_log" USING "btree" ("account_id", "id" DESC);


--
-- Name: time_calendar_oauth_states_expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_oauth_states_expiry" ON "public"."time_calendar_oauth_states" USING "btree" ("expires_at");


--
-- Name: time_calendar_one_destination; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_calendar_one_destination" ON "public"."time_calendar_calendars" USING "btree" ("account_id") WHERE "is_destination";


--
-- Name: time_calendar_one_in_flight_operation; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_calendar_one_in_flight_operation" ON "public"."time_calendar_outbox" USING "btree" ("link_id") WHERE ("status" = 'in_flight'::"text");


--
-- Name: time_calendar_one_queued_operation; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_calendar_one_queued_operation" ON "public"."time_calendar_outbox" USING "btree" ("link_id") WHERE ("status" = ANY (ARRAY['pending'::"text", 'failed'::"text"]));


--
-- Name: time_calendar_outbox_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_outbox_due" ON "public"."time_calendar_outbox" USING "btree" ("account_id", "next_attempt_at") WHERE ("status" = ANY (ARRAY['pending'::"text", 'failed'::"text"]));


--
-- Name: time_calendar_range_requests_by_calendar; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_range_requests_by_calendar" ON "public"."time_calendar_range_requests" USING "btree" ("calendar_id");


--
-- Name: time_calendar_recurring_links; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_calendar_recurring_links" ON "public"."time_calendar_links" USING "btree" ("calendar_id", "recurring_event_id", "original_start") WHERE ("recurring_event_id" IS NOT NULL);


--
-- Name: time_current_team_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_current_team_key" ON "public"."time_team_key_history" USING "btree" ("team_id") WHERE ("retired_at" IS NULL);


--
-- Name: time_directions_sibling_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_directions_sibling_order" ON "public"."time_directions" USING "btree" ("workspace_id", "project_id", "parent_id", "sort_order", "id");


--
-- Name: time_drafts_agent_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_drafts_agent_created" ON "public"."time_drafts" USING "btree" ("agent_member_id", "created_at" DESC);


--
-- Name: time_drafts_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_drafts_pending" ON "public"."time_drafts" USING "btree" ("workspace_id", "expires_at") WHERE ("status" = ANY (ARRAY['proposed'::"text", 'stale'::"text"]));


--
-- Name: time_drafts_sponsor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_drafts_sponsor" ON "public"."time_drafts" USING "btree" ("workspace_id", "sponsor_member_id", "created_at" DESC, "id");


--
-- Name: time_entity_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_entity_feed" ON "public"."time_activity" USING "btree" ("entity_type", "entity_id", "seq" DESC);


--
-- Name: time_focus_events_by_member; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_focus_events_by_member" ON "public"."time_focus_events" USING "btree" ("member_id", "at", "id");


--
-- Name: time_goal_directions_by_direction; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_goal_directions_by_direction" ON "public"."time_goal_directions" USING "btree" ("direction_id");


--
-- Name: time_goal_tasks_by_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_goal_tasks_by_task" ON "public"."time_goal_tasks" USING "btree" ("task_id");


--
-- Name: time_labels_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_labels_parent" ON "public"."time_labels" USING "btree" ("parent_label_id");


--
-- Name: time_labels_scope_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_labels_scope_name" ON "public"."time_labels" USING "btree" ("workspace_id", "team_id", "parent_label_id", "lower"("btrim"("name"))) NULLS NOT DISTINCT;


--
-- Name: time_members_by_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_members_by_user" ON "public"."time_members" USING "btree" ("auth_user_id") WHERE ("auth_user_id" IS NOT NULL);


--
-- Name: time_notification_deliveries_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_notification_deliveries_due" ON "public"."time_notification_deliveries" USING "btree" ("next_attempt_at") WHERE ("finished_at" IS NULL);


--
-- Name: time_notifications_inbox; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_notifications_inbox" ON "public"."time_notifications" USING "btree" ("recipient_member_id", "updated_at" DESC, "id") WHERE ("deleted_at" IS NULL);


--
-- Name: time_notifications_plan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_notifications_plan" ON "public"."time_notifications" USING "btree" ("entity_id") WHERE (("entity_type" = 'plan'::"text") AND ("resolved_at" IS NULL) AND ("deleted_at" IS NULL));


--
-- Name: time_notifications_snoozed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_notifications_snoozed" ON "public"."time_notifications" USING "btree" ("snoozed_until") WHERE ("deleted_at" IS NULL);


--
-- Name: time_one_catalog_migration; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_one_catalog_migration" ON "public"."time_activity" USING "btree" ("workspace_id") WHERE ("event_type" = 'system.migrated'::"text");


--
-- Name: time_one_family; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_one_family" ON "public"."time_workspaces" USING "btree" ("mode") WHERE (("mode" = 'family'::"text") AND ("deleted_at" IS NULL));


--
-- Name: time_plans_by_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_plans_by_task" ON "public"."time_plans" USING "btree" ("task_id") WHERE ("task_id" IS NOT NULL);


--
-- Name: time_plans_pending_reminder_start; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_plans_pending_reminder_start" ON "public"."time_plans" USING "btree" ("starts_at") WHERE (("time_mode" = 'timed'::"text") AND ("completed_at" IS NULL) AND ("canceled_at" IS NULL) AND ("deleted_at" IS NULL));


--
-- Name: time_plans_range_by_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_plans_range_by_workspace" ON "public"."time_plans" USING "btree" ("workspace_id", "plan_date") WHERE ("deleted_at" IS NULL);


--
-- Name: time_plans_recurrence_tasks; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_plans_recurrence_tasks" ON "public"."time_plans" USING "btree" ("series_id", "plan_date") WHERE (("kind" = 'task'::"text") AND ("task_id" IS NULL) AND ("deleted_at" IS NULL) AND ("completed_at" IS NULL) AND ("canceled_at" IS NULL));


--
-- Name: time_project_teams_by_team; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_project_teams_by_team" ON "public"."time_project_teams" USING "btree" ("workspace_id", "team_id", "project_id");


--
-- Name: time_projects_by_lead; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_projects_by_lead" ON "public"."time_projects" USING "btree" ("workspace_id", "lead_member_id") WHERE ("lead_member_id" IS NOT NULL);


--
-- Name: time_projects_by_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_projects_by_status" ON "public"."time_projects" USING "btree" ("workspace_id", "status") WHERE ("deleted_at" IS NULL);


--
-- Name: time_projects_lead_team; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_projects_lead_team" ON "public"."time_projects" USING "btree" ("workspace_id", "lead_team_id");


--
-- Name: time_projects_visible_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_projects_visible_order" ON "public"."time_projects" USING "btree" ("workspace_id", "sort_order", "id") WHERE ("deleted_at" IS NULL);


--
-- Name: time_recurrences_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_recurrences_owner" ON "public"."time_recurrence_series" USING "btree" ("workspace_id", "member_id", "anchor_date", "id");


--
-- Name: time_task_batch_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_task_batch_active" ON "public"."time_task_batches" USING "btree" ("workspace_id") WHERE ("phase" = 'applying'::"text");


--
-- Name: time_task_batch_undoing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_task_batch_undoing" ON "public"."time_task_batches" USING "btree" ("workspace_id") WHERE ("phase" = 'undoing'::"text");


--
-- Name: time_task_completion_entries_by_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_task_completion_entries_by_task" ON "public"."time_task_completion_entries" USING "btree" ("task_id");


--
-- Name: time_task_identifiers_by_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_task_identifiers_by_task" ON "public"."time_task_identifiers" USING "btree" ("task_id");


--
-- Name: time_task_labels_by_label; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_task_labels_by_label" ON "public"."time_task_labels" USING "btree" ("label_id");


--
-- Name: time_task_one_current_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_task_one_current_identifier" ON "public"."time_task_identifiers" USING "btree" ("task_id") WHERE "is_current";


--
-- Name: time_task_one_duplicate; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_task_one_duplicate" ON "public"."time_task_relations" USING "btree" ("task_id") WHERE ("type" = 'duplicate'::"text");


--
-- Name: time_task_relations_incoming; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_task_relations_incoming" ON "public"."time_task_relations" USING "btree" ("related_task_id", "type");


--
-- Name: time_tasks_assignee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_tasks_assignee" ON "public"."time_tasks" USING "btree" ("assignee_member_id") WHERE ("assignee_member_id" IS NOT NULL);


--
-- Name: time_tasks_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_tasks_parent" ON "public"."time_tasks" USING "btree" ("parent_task_id");


--
-- Name: time_tasks_project_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_tasks_project_order" ON "public"."time_tasks" USING "btree" ("project_id", "direction_id", "sort_order", "id");


--
-- Name: time_tasks_state; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_tasks_state" ON "public"."time_tasks" USING "btree" ("state_id");


--
-- Name: time_tasks_trash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_tasks_trash" ON "public"."time_tasks" USING "btree" ("workspace_id", "team_id", "deleted_at") WHERE ("deleted_at" IS NOT NULL);


--
-- Name: time_team_members_by_member; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_team_members_by_member" ON "public"."time_team_members" USING "btree" ("member_id", "team_id");


--
-- Name: time_weekly_goals_project_week_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_weekly_goals_project_week_order" ON "public"."time_weekly_goals" USING "btree" ("workspace_id", "project_id", "week_start", "sort_order", "id");


--
-- Name: time_work_active_task; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_work_active_task" ON "public"."time_work_sessions" USING "btree" ("member_id", "task_id") WHERE (("task_id" IS NOT NULL) AND ("finished_at" IS NULL) AND ("deleted_at" IS NULL));


--
-- Name: time_work_actual_from_plan; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_work_actual_from_plan" ON "public"."time_work_sessions" USING "btree" ("plan_id") WHERE (("source" = 'from_plan'::"text") AND ("plan_id" IS NOT NULL));


--
-- Name: time_work_intervals_by_member; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_intervals_by_member" ON "public"."time_work_intervals" USING "btree" ("member_id", "start_at") WHERE ("deleted_at" IS NULL);


--
-- Name: time_work_intervals_by_project; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_intervals_by_project" ON "public"."time_work_intervals" USING "btree" ("project_id_snapshot", "start_at") WHERE ("deleted_at" IS NULL);


--
-- Name: time_work_intervals_by_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_intervals_by_session" ON "public"."time_work_intervals" USING "btree" ("session_id", "start_at", "id");


--
-- Name: time_work_intervals_by_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_intervals_by_task" ON "public"."time_work_intervals" USING "btree" ("task_id_snapshot", "start_at") WHERE ("deleted_at" IS NULL);


--
-- Name: time_work_intervals_by_team; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_intervals_by_team" ON "public"."time_work_intervals" USING "btree" ("team_id_snapshot", "start_at") WHERE ("deleted_at" IS NULL);


--
-- Name: time_work_one_open_interval; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_work_one_open_interval" ON "public"."time_work_intervals" USING "btree" ("session_id") WHERE (("end_at" IS NULL) AND ("deleted_at" IS NULL));


--
-- Name: time_work_review; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_review" ON "public"."time_work_intervals" USING "btree" ("member_id", "start_at") WHERE ("needs_review" AND ("deleted_at" IS NULL));


--
-- Name: time_work_sessions_active_group; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_sessions_active_group" ON "public"."time_work_sessions" USING "btree" ("member_id", "parallel_group_id") WHERE ("finished_at" IS NULL);


--
-- Name: time_work_sessions_by_member; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_sessions_by_member" ON "public"."time_work_sessions" USING "btree" ("member_id", "started_at", "id");


--
-- Name: time_work_sessions_by_task; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_work_sessions_by_task" ON "public"."time_work_sessions" USING "btree" ("task_id") WHERE ("task_id" IS NOT NULL);


--
-- Name: time_workflow_default_per_type; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_workflow_default_per_type" ON "public"."time_workflow_states" USING "btree" ("team_id", "type") WHERE "is_type_default";


--
-- Name: time_workflow_duplicate_per_team; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "time_workflow_duplicate_per_team" ON "public"."time_workflow_states" USING "btree" ("team_id") WHERE "is_duplicate_state";


--
-- Name: time_workspace_feed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "time_workspace_feed" ON "public"."time_activity" USING "btree" ("workspace_id", "seq" DESC);


--
-- Name: money_line_items audit_money_line_items_edits; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_transactions audit_money_transactions_edits; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: checkup_completions checkup_completion_after_delete_trigger; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: checkup_completions checkup_completion_after_insert_trigger; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: checkup_completions checkup_completion_after_update_trigger; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: checkup_items checkup_item_after_update_trigger; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: checkup_items checkup_item_set_next_due_insert; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_budget_targets enforce_money_budget_targets_invariants; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_categories enforce_money_categories_invariants; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_import_grants enforce_money_import_grant_authority; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_categories prevent_money_categories_delete; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_transfer_self_aliases set_money_transfer_self_aliases_normalized_alias; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_members time_account_unlinked; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: allowed_users time_allowlist_changed; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_audit_events time_audit_append_only; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_calendar_calendars time_calendar_clear_range_requests; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_calendar_plan_change; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_calendar_plan_purge; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_members time_calendar_suspend_member; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_members time_check_member; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_member_settings time_check_member_zone; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_teams time_check_team; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_teams time_check_team_zone; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_workspaces time_check_workspace_mode; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_workspaces time_check_workspace_zone; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_directions time_direction_check_ancestry; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_draft_ops time_draft_operation_guard; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_drafts time_draft_record_guard; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_weekly_goals time_goal_capture_work; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_goal_directions time_goal_direction_guard_binding; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_goal_tasks time_goal_task_guard_binding; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_activity time_guard_activity; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_labels time_label_assignments; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_labels time_label_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_labels time_label_publish; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_labels time_label_remove_assignments; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_drafts time_live_drafts; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_weekly_goals time_live_goals; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_notifications time_live_inbox; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_member_settings time_live_member_preferences; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_notification_prefs time_live_notification_preferences; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_planner_preferences time_live_planner_preferences; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_live_plans; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_live_tasks; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_timer_state time_live_timer; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_members time_member_recheck_project_leads; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_members time_member_revision; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_plan_occurrence_change; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_plan_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_plan_publish_change; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_plans time_plan_sync_reminders; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_activity time_prepare_activity; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_projects time_project_link_leading_team; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_projects time_project_prepare_strategy; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_projects time_project_publish_strategy; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_project_teams time_project_team_recheck_leads; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_activity time_protect_activity; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_activity time_purge_entity_history; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_activity time_queue_activity; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_recurrence_series time_recurrence_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_recurrence_series time_recurrence_publish; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_member_settings time_settings_revision; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_auto_complete_parent; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_draft_origin; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_family_require_choice; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_task_labels time_task_label_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_links_prepare_state; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_prepare_workflow; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_publish_change; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_register_identifier; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_task_relations time_task_relation_duplicate; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_task_relations time_task_relation_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_remove_old_team_labels; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_restore_batch_dates; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_restore_completion_dates; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_sync_plans; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_timer_before_purge; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_timer_transition; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_tracking_actual; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_tasks time_task_tree_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "time_task_tree_insert" AFTER INSERT ON "public"."time_tasks" DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION "public"."time_check_task_tree"();


--
-- Name: time_tasks time_task_tree_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "time_task_tree_update" AFTER UPDATE ON "public"."time_tasks" DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW WHEN ((("old"."parent_task_id" IS DISTINCT FROM "new"."parent_task_id") OR ("old"."team_id" <> "new"."team_id") OR ("old"."project_id" IS DISTINCT FROM "new"."project_id") OR ("old"."direction_id" IS DISTINCT FROM "new"."direction_id") OR (("old"."deleted_at" IS NOT NULL) AND ("new"."deleted_at" IS NULL)))) EXECUTE FUNCTION "public"."time_check_task_tree"();


--
-- Name: time_tasks time_task_validate_fields; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_teams time_team_check_subtask_depth; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_team_members time_team_member_revision; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_team_members time_team_membership_recheck_project_leads; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_teams time_team_refresh_task_identifiers; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_teams time_team_revision; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_teams time_team_workflow_defaults; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_event_types time_validate_event_names; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_weekly_goals time_weekly_goal_guard_period; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_weekly_goals time_weekly_goal_publish_change; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_work_intervals time_work_interval_activity; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_work_intervals time_work_interval_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_work_intervals time_work_interval_timer_binding; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "time_work_interval_timer_binding" AFTER INSERT OR DELETE OR UPDATE ON "public"."time_work_intervals" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."time_check_timer_binding"();


--
-- Name: time_work_sessions time_work_session_activity; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_work_sessions time_work_session_draft_origin; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_work_sessions time_work_session_prepare; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_work_sessions time_work_session_timer_binding; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "time_work_session_timer_binding" AFTER INSERT OR DELETE OR UPDATE ON "public"."time_work_sessions" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."time_check_timer_binding"();


--
-- Name: time_work_sessions time_work_session_trash; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_timer_state time_work_timer_binding; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER "time_work_timer_binding" AFTER INSERT OR DELETE OR UPDATE ON "public"."time_timer_state" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "public"."time_check_timer_binding"();


--
-- Name: time_workflow_states time_workflow_revision; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_workspaces time_workspace_revision; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: time_workspaces time_workspace_seed_strategy; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: body_site_catalog update_body_site_catalog_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: checkup_items update_checkup_items_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: conditions update_conditions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: finding_type_catalog update_finding_type_catalog_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: measurement_catalog update_measurement_catalog_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: measurements update_measurements_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: med_dose_events update_med_dose_events_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: med_regimens update_med_regimens_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: medical_records update_medical_records_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: medication_refill_snoozes update_medication_refill_snoozes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_accounts update_money_accounts_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_budget_targets update_money_budget_targets_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_cards update_money_cards_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_categories update_money_categories_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_category_rules update_money_category_rules_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_fx_rates update_money_fx_rates_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_import_batch_brand_resolutions update_money_import_batch_brand_resolutions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_import_grants update_money_import_grants_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_line_items update_money_line_items_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_transaction_brand_aliases update_money_transaction_brand_aliases_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_transaction_brands update_money_transaction_brands_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_transactions update_money_transactions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: money_transfer_self_aliases update_money_transfer_self_aliases_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: notification_routing update_notification_routing_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: observation_catalog update_observation_catalog_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: persons update_persons_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: record_findings update_record_findings_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: record_observations update_record_observations_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: user_preferences update_user_preferences_updated_at; Type: TRIGGER; Schema: public; Owner: -
--
--
-- Name: allowed_users allowed_users_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."allowed_users"
    ADD CONSTRAINT "allowed_users_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: body_site_catalog body_site_catalog_parent_site_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."body_site_catalog"
    ADD CONSTRAINT "body_site_catalog_parent_site_code_fkey" FOREIGN KEY ("parent_site_code") REFERENCES "public"."body_site_catalog"("site_code") ON DELETE SET NULL;


--
-- Name: checkup_completions checkup_completions_checkup_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."checkup_completions"
    ADD CONSTRAINT "checkup_completions_checkup_item_id_fkey" FOREIGN KEY ("checkup_item_id") REFERENCES "public"."checkup_items"("id") ON DELETE CASCADE;


--
-- Name: checkup_completions checkup_completions_evidence_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."checkup_completions"
    ADD CONSTRAINT "checkup_completions_evidence_record_id_fkey" FOREIGN KEY ("evidence_record_id") REFERENCES "public"."medical_records"("id") ON DELETE SET NULL;


--
-- Name: checkup_items checkup_items_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."checkup_items"
    ADD CONSTRAINT "checkup_items_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: condition_records condition_records_condition_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."condition_records"
    ADD CONSTRAINT "condition_records_condition_id_fkey" FOREIGN KEY ("condition_id") REFERENCES "public"."conditions"("id") ON DELETE CASCADE;


--
-- Name: condition_records condition_records_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."condition_records"
    ADD CONSTRAINT "condition_records_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."medical_records"("id") ON DELETE CASCADE;


--
-- Name: conditions conditions_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."conditions"
    ADD CONSTRAINT "conditions_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: mcp_oauth_authorization_codes mcp_oauth_authorization_codes_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_authorization_codes"
    ADD CONSTRAINT "mcp_oauth_authorization_codes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."mcp_oauth_clients"("client_id") ON DELETE CASCADE;


--
-- Name: mcp_oauth_authorization_codes mcp_oauth_authorization_codes_time_consent_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_authorization_codes"
    ADD CONSTRAINT "mcp_oauth_authorization_codes_time_consent_team_id_fkey" FOREIGN KEY ("time_consent_team_id") REFERENCES "public"."time_teams"("id") ON DELETE SET NULL;


--
-- Name: mcp_oauth_grants mcp_oauth_grants_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_grants"
    ADD CONSTRAINT "mcp_oauth_grants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."mcp_oauth_clients"("client_id") ON DELETE CASCADE;


--
-- Name: mcp_oauth_grants mcp_oauth_grants_rotated_from_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."mcp_oauth_grants"
    ADD CONSTRAINT "mcp_oauth_grants_rotated_from_fkey" FOREIGN KEY ("rotated_from") REFERENCES "public"."mcp_oauth_grants"("id") ON DELETE SET NULL;


--
-- Name: measurements measurements_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."measurements"
    ADD CONSTRAINT "measurements_catalog_id_fkey" FOREIGN KEY ("catalog_id") REFERENCES "public"."measurement_catalog"("id") ON DELETE RESTRICT;


--
-- Name: measurements measurements_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."measurements"
    ADD CONSTRAINT "measurements_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: measurements measurements_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."measurements"
    ADD CONSTRAINT "measurements_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: med_dose_events med_dose_events_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_dose_events"
    ADD CONSTRAINT "med_dose_events_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: med_dose_events med_dose_events_regimen_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_dose_events"
    ADD CONSTRAINT "med_dose_events_regimen_id_fkey" FOREIGN KEY ("regimen_id") REFERENCES "public"."med_regimens"("id") ON DELETE CASCADE;


--
-- Name: med_inventory_transactions med_inventory_transactions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_inventory_transactions"
    ADD CONSTRAINT "med_inventory_transactions_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."med_dose_events"("id") ON DELETE SET NULL;


--
-- Name: med_inventory_transactions med_inventory_transactions_regimen_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_inventory_transactions"
    ADD CONSTRAINT "med_inventory_transactions_regimen_id_fkey" FOREIGN KEY ("regimen_id") REFERENCES "public"."med_regimens"("id") ON DELETE CASCADE;


--
-- Name: med_regimens med_regimens_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."med_regimens"
    ADD CONSTRAINT "med_regimens_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: medical_records medical_records_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: medical_records medical_records_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medical_records"
    ADD CONSTRAINT "medical_records_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: medication_refill_snoozes medication_refill_snoozes_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medication_refill_snoozes"
    ADD CONSTRAINT "medication_refill_snoozes_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: medication_refill_snoozes medication_refill_snoozes_regimen_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."medication_refill_snoozes"
    ADD CONSTRAINT "medication_refill_snoozes_regimen_id_fkey" FOREIGN KEY ("regimen_id") REFERENCES "public"."med_regimens"("id") ON DELETE CASCADE;


--
-- Name: money_accounts money_accounts_owner_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_accounts"
    ADD CONSTRAINT "money_accounts_owner_person_id_fkey" FOREIGN KEY ("owner_person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_budget_targets money_budget_targets_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_budget_targets"
    ADD CONSTRAINT "money_budget_targets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."money_categories"("id") ON DELETE CASCADE;


--
-- Name: money_budget_targets money_budget_targets_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_budget_targets"
    ADD CONSTRAINT "money_budget_targets_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_cards money_cards_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_cards"
    ADD CONSTRAINT "money_cards_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."money_accounts"("id") ON DELETE CASCADE;


--
-- Name: money_categories money_categories_canonical_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_categories"
    ADD CONSTRAINT "money_categories_canonical_category_id_fkey" FOREIGN KEY ("canonical_category_id") REFERENCES "public"."money_categories"("id") ON DELETE RESTRICT;


--
-- Name: money_categories money_categories_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_categories"
    ADD CONSTRAINT "money_categories_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: money_categories money_categories_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_categories"
    ADD CONSTRAINT "money_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_category_rule_run_steps money_category_rule_run_steps_next_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_run_steps"
    ADD CONSTRAINT "money_category_rule_run_steps_next_category_id_fkey" FOREIGN KEY ("next_category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_category_rule_run_steps money_category_rule_run_steps_previous_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_run_steps"
    ADD CONSTRAINT "money_category_rule_run_steps_previous_category_id_fkey" FOREIGN KEY ("previous_category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_category_rule_run_steps money_category_rule_run_steps_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_run_steps"
    ADD CONSTRAINT "money_category_rule_run_steps_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "public"."money_category_rules"("id") ON DELETE SET NULL;


--
-- Name: money_category_rule_run_steps money_category_rule_run_steps_rule_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_run_steps"
    ADD CONSTRAINT "money_category_rule_run_steps_rule_run_id_fkey" FOREIGN KEY ("rule_run_id") REFERENCES "public"."money_category_rule_runs"("id") ON DELETE CASCADE;


--
-- Name: money_category_rule_runs money_category_rule_runs_final_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_final_category_id_fkey" FOREIGN KEY ("final_category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_category_rule_runs money_category_rule_runs_line_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_line_item_id_fkey" FOREIGN KEY ("line_item_id") REFERENCES "public"."money_line_items"("id") ON DELETE CASCADE;


--
-- Name: money_category_rule_runs money_category_rule_runs_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_category_rule_runs money_category_rule_runs_starting_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_starting_category_id_fkey" FOREIGN KEY ("starting_category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_category_rule_runs money_category_rule_runs_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."money_transactions"("id") ON DELETE CASCADE;


--
-- Name: money_category_rule_runs money_category_rule_runs_triggered_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rule_runs"
    ADD CONSTRAINT "money_category_rule_runs_triggered_by_user_id_fkey" FOREIGN KEY ("triggered_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: money_category_rules money_category_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rules"
    ADD CONSTRAINT "money_category_rules_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: money_category_rules money_category_rules_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rules"
    ADD CONSTRAINT "money_category_rules_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_category_rules money_category_rules_target_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_category_rules"
    ADD CONSTRAINT "money_category_rules_target_category_id_fkey" FOREIGN KEY ("target_category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_import_batch_brand_resolutions money_import_batch_brand_resolutions_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_brand_resolutions"
    ADD CONSTRAINT "money_import_batch_brand_resolutions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."money_import_batches"("id") ON DELETE CASCADE;


--
-- Name: money_import_batch_brand_resolutions money_import_batch_brand_resolutions_selected_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_brand_resolutions"
    ADD CONSTRAINT "money_import_batch_brand_resolutions_selected_brand_id_fkey" FOREIGN KEY ("selected_brand_id") REFERENCES "public"."money_transaction_brands"("id") ON DELETE SET NULL;


--
-- Name: money_import_batch_brand_resolutions money_import_batch_brand_resolutions_suggested_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_brand_resolutions"
    ADD CONSTRAINT "money_import_batch_brand_resolutions_suggested_brand_id_fkey" FOREIGN KEY ("suggested_brand_id") REFERENCES "public"."money_transaction_brands"("id") ON DELETE SET NULL;


--
-- Name: money_import_batch_rows money_import_batch_rows_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_rows"
    ADD CONSTRAINT "money_import_batch_rows_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."money_import_batches"("id") ON DELETE CASCADE;


--
-- Name: money_import_batch_rows money_import_batch_rows_line_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_rows"
    ADD CONSTRAINT "money_import_batch_rows_line_item_id_fkey" FOREIGN KEY ("line_item_id") REFERENCES "public"."money_line_items"("id") ON DELETE SET NULL;


--
-- Name: money_import_batch_rows money_import_batch_rows_parent_row_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_rows"
    ADD CONSTRAINT "money_import_batch_rows_parent_row_id_fkey" FOREIGN KEY ("parent_row_id") REFERENCES "public"."money_import_batch_rows"("id") ON DELETE CASCADE;


--
-- Name: money_import_batch_rows money_import_batch_rows_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batch_rows"
    ADD CONSTRAINT "money_import_batch_rows_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."money_transactions"("id") ON DELETE SET NULL;


--
-- Name: money_import_batches money_import_batches_payer_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batches"
    ADD CONSTRAINT "money_import_batches_payer_person_id_fkey" FOREIGN KEY ("payer_person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_import_batches money_import_batches_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_batches"
    ADD CONSTRAINT "money_import_batches_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."money_import_sessions"("id") ON DELETE SET NULL;


--
-- Name: money_import_grants money_import_grants_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_grants"
    ADD CONSTRAINT "money_import_grants_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_import_sessions money_import_sessions_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_sessions"
    ADD CONSTRAINT "money_import_sessions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."money_import_batches"("id") ON DELETE SET NULL;


--
-- Name: money_import_sessions money_import_sessions_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_sessions"
    ADD CONSTRAINT "money_import_sessions_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."money_import_grants"("id") ON DELETE CASCADE;


--
-- Name: money_import_sessions money_import_sessions_payer_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_import_sessions"
    ADD CONSTRAINT "money_import_sessions_payer_person_id_fkey" FOREIGN KEY ("payer_person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_line_items money_line_items_beneficiary_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_beneficiary_person_id_fkey" FOREIGN KEY ("beneficiary_person_id") REFERENCES "public"."persons"("id") ON DELETE SET NULL;


--
-- Name: money_line_items money_line_items_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_line_items money_line_items_last_category_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_last_category_rule_id_fkey" FOREIGN KEY ("last_category_rule_id") REFERENCES "public"."money_category_rules"("id") ON DELETE SET NULL;


--
-- Name: money_line_items money_line_items_last_category_rule_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_last_category_rule_run_id_fkey" FOREIGN KEY ("last_category_rule_run_id") REFERENCES "public"."money_category_rule_runs"("id") ON DELETE SET NULL;


--
-- Name: money_line_items money_line_items_related_line_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_related_line_item_id_fkey" FOREIGN KEY ("related_line_item_id") REFERENCES "public"."money_line_items"("id") ON DELETE SET NULL;


--
-- Name: money_line_items money_line_items_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_line_items"
    ADD CONSTRAINT "money_line_items_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."money_transactions"("id") ON DELETE CASCADE;


--
-- Name: money_mcc_canonical_category_map money_mcc_canonical_category_map_canonical_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_mcc_canonical_category_map"
    ADD CONSTRAINT "money_mcc_canonical_category_map_canonical_category_id_fkey" FOREIGN KEY ("canonical_category_id") REFERENCES "public"."money_categories"("id") ON DELETE SET NULL;


--
-- Name: money_transaction_brand_aliases money_transaction_brand_aliases_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_brand_aliases"
    ADD CONSTRAINT "money_transaction_brand_aliases_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."money_transaction_brands"("id") ON DELETE CASCADE;


--
-- Name: money_transaction_edit_audits money_transaction_edit_audits_edited_by_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_edit_audits"
    ADD CONSTRAINT "money_transaction_edit_audits_edited_by_auth_user_id_fkey" FOREIGN KEY ("edited_by_auth_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: money_transaction_edit_audits money_transaction_edit_audits_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transaction_edit_audits"
    ADD CONSTRAINT "money_transaction_edit_audits_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "public"."money_transactions"("id") ON DELETE CASCADE;


--
-- Name: money_transactions money_transactions_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transactions"
    ADD CONSTRAINT "money_transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."money_accounts"("id") ON DELETE CASCADE;


--
-- Name: money_transactions money_transactions_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transactions"
    ADD CONSTRAINT "money_transactions_brand_id_fkey" FOREIGN KEY ("brand_id") REFERENCES "public"."money_transaction_brands"("id") ON DELETE SET NULL;


--
-- Name: money_transactions money_transactions_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transactions"
    ADD CONSTRAINT "money_transactions_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "public"."money_cards"("id") ON DELETE SET NULL;


--
-- Name: money_transactions money_transactions_payer_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transactions"
    ADD CONSTRAINT "money_transactions_payer_person_id_fkey" FOREIGN KEY ("payer_person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: money_transfer_self_aliases money_transfer_self_aliases_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."money_transfer_self_aliases"
    ADD CONSTRAINT "money_transfer_self_aliases_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: notification_digests notification_digests_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_digests"
    ADD CONSTRAINT "notification_digests_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: notification_digests notification_digests_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_digests"
    ADD CONSTRAINT "notification_digests_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: notification_routing notification_routing_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_routing"
    ADD CONSTRAINT "notification_routing_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: notification_routing notification_routing_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."notification_routing"
    ADD CONSTRAINT "notification_routing_recipient_user_id_fkey" FOREIGN KEY ("recipient_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: persons persons_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."persons"
    ADD CONSTRAINT "persons_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: push_subscriptions push_subscriptions_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."push_subscriptions"
    ADD CONSTRAINT "push_subscriptions_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: record_attachments record_attachments_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_attachments"
    ADD CONSTRAINT "record_attachments_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."medical_records"("id") ON DELETE CASCADE;


--
-- Name: record_extraction_issues record_extraction_issues_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_extraction_issues"
    ADD CONSTRAINT "record_extraction_issues_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."medical_records"("id") ON DELETE CASCADE;


--
-- Name: record_findings record_findings_body_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_findings"
    ADD CONSTRAINT "record_findings_body_site_id_fkey" FOREIGN KEY ("body_site_id") REFERENCES "public"."body_site_catalog"("id") ON DELETE SET NULL;


--
-- Name: record_findings record_findings_finding_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_findings"
    ADD CONSTRAINT "record_findings_finding_type_id_fkey" FOREIGN KEY ("finding_type_id") REFERENCES "public"."finding_type_catalog"("id") ON DELETE SET NULL;


--
-- Name: record_findings record_findings_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_findings"
    ADD CONSTRAINT "record_findings_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE CASCADE;


--
-- Name: record_findings record_findings_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_findings"
    ADD CONSTRAINT "record_findings_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."medical_records"("id") ON DELETE CASCADE;


--
-- Name: record_observations record_observations_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_observations"
    ADD CONSTRAINT "record_observations_catalog_id_fkey" FOREIGN KEY ("catalog_id") REFERENCES "public"."observation_catalog"("id") ON DELETE SET NULL;


--
-- Name: record_observations record_observations_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."record_observations"
    ADD CONSTRAINT "record_observations_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "public"."medical_records"("id") ON DELETE CASCADE;


--
-- Name: time_activity time_activity_event_type_entity_type_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_event_type_entity_type_fkey" FOREIGN KEY ("event_type", "entity_type") REFERENCES "public"."time_event_types"("code", "entity_type");


--
-- Name: time_activity_outbox time_activity_outbox_workspace_id_activity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity_outbox"
    ADD CONSTRAINT "time_activity_outbox_workspace_id_activity_id_fkey" FOREIGN KEY ("workspace_id", "activity_id") REFERENCES "public"."time_activity"("workspace_id", "id");


--
-- Name: time_activity time_activity_workspace_id_actor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_workspace_id_actor_member_id_fkey" FOREIGN KEY ("workspace_id", "actor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_activity time_activity_workspace_id_confirmed_by_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_workspace_id_confirmed_by_member_id_fkey" FOREIGN KEY ("workspace_id", "confirmed_by_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_activity time_activity_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id");


--
-- Name: time_activity time_activity_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_activity time_activity_workspace_id_undo_of_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_activity"
    ADD CONSTRAINT "time_activity_workspace_id_undo_of_id_fkey" FOREIGN KEY ("workspace_id", "undo_of_id") REFERENCES "public"."time_activity"("workspace_id", "id");


--
-- Name: time_agent_grants time_agent_grants_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."mcp_oauth_grants"("id") ON DELETE CASCADE;


--
-- Name: time_agent_grants time_agent_grants_workspace_id_agent_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_workspace_id_agent_member_id_fkey" FOREIGN KEY ("workspace_id", "agent_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_agent_grants time_agent_grants_workspace_id_consented_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_workspace_id_consented_team_id_fkey" FOREIGN KEY ("workspace_id", "consented_team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_agent_grants time_agent_grants_workspace_id_registered_by_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_workspace_id_registered_by_member_id_fkey" FOREIGN KEY ("workspace_id", "registered_by_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_agent_grants time_agent_grants_workspace_id_revoked_by_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_workspace_id_revoked_by_member_id_fkey" FOREIGN KEY ("workspace_id", "revoked_by_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_agent_grants time_agent_grants_workspace_id_sponsor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_agent_grants"
    ADD CONSTRAINT "time_agent_grants_workspace_id_sponsor_member_id_fkey" FOREIGN KEY ("workspace_id", "sponsor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_audit_events time_audit_events_workspace_id_actor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_audit_events"
    ADD CONSTRAINT "time_audit_events_workspace_id_actor_member_id_fkey" FOREIGN KEY ("workspace_id", "actor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_audit_events time_audit_events_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_audit_events"
    ADD CONSTRAINT "time_audit_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id");


--
-- Name: time_calendar_accounts time_calendar_accounts_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_accounts"
    ADD CONSTRAINT "time_calendar_accounts_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_calendar_calendars time_calendar_calendars_workspace_id_member_id_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_calendars"
    ADD CONSTRAINT "time_calendar_calendars_workspace_id_member_id_account_id_fkey" FOREIGN KEY ("workspace_id", "member_id", "account_id") REFERENCES "public"."time_calendar_accounts"("workspace_id", "member_id", "id") ON DELETE CASCADE;


--
-- Name: time_calendar_calendars time_calendar_calendars_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_calendars"
    ADD CONSTRAINT "time_calendar_calendars_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_calendar_channels time_calendar_channels_account_id_calendar_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_channels"
    ADD CONSTRAINT "time_calendar_channels_account_id_calendar_id_fkey" FOREIGN KEY ("account_id", "calendar_id") REFERENCES "public"."time_calendar_calendars"("account_id", "id") ON DELETE CASCADE;


--
-- Name: time_calendar_channels time_calendar_channels_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_channels"
    ADD CONSTRAINT "time_calendar_channels_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."time_calendar_accounts"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_credentials time_calendar_credentials_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_credentials"
    ADD CONSTRAINT "time_calendar_credentials_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."time_calendar_accounts"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_events time_calendar_events_calendar_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_events"
    ADD CONSTRAINT "time_calendar_events_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "public"."time_calendar_calendars"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_ignored time_calendar_ignored_calendar_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_ignored"
    ADD CONSTRAINT "time_calendar_ignored_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "public"."time_calendar_calendars"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_links time_calendar_links_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_links"
    ADD CONSTRAINT "time_calendar_links_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."time_plans"("id") ON DELETE SET NULL;


--
-- Name: time_calendar_links time_calendar_links_workspace_id_member_id_calendar_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_links"
    ADD CONSTRAINT "time_calendar_links_workspace_id_member_id_calendar_id_fkey" FOREIGN KEY ("workspace_id", "member_id", "calendar_id") REFERENCES "public"."time_calendar_calendars"("workspace_id", "member_id", "id") ON DELETE CASCADE;


--
-- Name: time_calendar_oauth_states time_calendar_oauth_states_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_oauth_states"
    ADD CONSTRAINT "time_calendar_oauth_states_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_oauth_states time_calendar_oauth_states_workspace_id_member_id_account__fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_oauth_states"
    ADD CONSTRAINT "time_calendar_oauth_states_workspace_id_member_id_account__fkey" FOREIGN KEY ("workspace_id", "member_id", "account_id") REFERENCES "public"."time_calendar_accounts"("workspace_id", "member_id", "id") ON DELETE CASCADE;


--
-- Name: time_calendar_oauth_states time_calendar_oauth_states_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_oauth_states"
    ADD CONSTRAINT "time_calendar_oauth_states_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_calendar_outbox time_calendar_outbox_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_outbox"
    ADD CONSTRAINT "time_calendar_outbox_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."time_calendar_accounts"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_outbox time_calendar_outbox_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_outbox"
    ADD CONSTRAINT "time_calendar_outbox_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "public"."time_calendar_links"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_pending_deletions time_calendar_pending_deletions_calendar_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_pending_deletions"
    ADD CONSTRAINT "time_calendar_pending_deletions_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "public"."time_calendar_calendars"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_range_requests time_calendar_range_requests_calendar_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_range_requests"
    ADD CONSTRAINT "time_calendar_range_requests_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "public"."time_calendar_calendars"("id") ON DELETE CASCADE;


--
-- Name: time_calendar_sync_log time_calendar_sync_log_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_calendar_sync_log"
    ADD CONSTRAINT "time_calendar_sync_log_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "public"."time_calendar_accounts"("id") ON DELETE CASCADE;


--
-- Name: time_directions time_catalog_directions_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_catalog_directions_parent_fk" FOREIGN KEY ("workspace_id", "project_id", "parent_id") REFERENCES "public"."time_directions"("workspace_id", "project_id", "id") ON DELETE RESTRICT DEFERRABLE;


--
-- Name: time_directions time_catalog_directions_project_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_catalog_directions_project_fk" FOREIGN KEY ("workspace_id", "project_id") REFERENCES "public"."time_projects"("workspace_id", "id") ON DELETE RESTRICT;


--
-- Name: time_projects time_catalog_projects_lead_team_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_catalog_projects_lead_team_fk" FOREIGN KEY ("workspace_id", "lead_team_id") REFERENCES "public"."time_teams"("workspace_id", "id") ON DELETE RESTRICT;


--
-- Name: time_projects time_catalog_projects_workspace_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_catalog_projects_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE RESTRICT;


--
-- Name: time_weekly_goals time_catalog_weekly_goals_project_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_catalog_weekly_goals_project_fk" FOREIGN KEY ("workspace_id", "project_id") REFERENCES "public"."time_projects"("workspace_id", "id") ON DELETE RESTRICT;


--
-- Name: time_directions time_directions_created_by_catalog; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_directions_created_by_catalog" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_directions time_directions_updated_by_catalog; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_directions"
    ADD CONSTRAINT "time_directions_updated_by_catalog" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_draft_apply_contexts time_draft_apply_contexts_workspace_id_agent_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_apply_contexts"
    ADD CONSTRAINT "time_draft_apply_contexts_workspace_id_agent_member_id_fkey" FOREIGN KEY ("workspace_id", "agent_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_draft_apply_contexts time_draft_apply_contexts_workspace_id_confirmer_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_apply_contexts"
    ADD CONSTRAINT "time_draft_apply_contexts_workspace_id_confirmer_member_id_fkey" FOREIGN KEY ("workspace_id", "confirmer_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_draft_apply_contexts time_draft_apply_contexts_workspace_id_draft_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_apply_contexts"
    ADD CONSTRAINT "time_draft_apply_contexts_workspace_id_draft_id_fkey" FOREIGN KEY ("workspace_id", "draft_id") REFERENCES "public"."time_drafts"("workspace_id", "id");


--
-- Name: time_draft_client_requests time_draft_client_requests_workspace_id_agent_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_client_requests"
    ADD CONSTRAINT "time_draft_client_requests_workspace_id_agent_member_id_fkey" FOREIGN KEY ("workspace_id", "agent_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_draft_client_requests time_draft_client_requests_workspace_id_consented_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_client_requests"
    ADD CONSTRAINT "time_draft_client_requests_workspace_id_consented_team_id_fkey" FOREIGN KEY ("workspace_id", "consented_team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_draft_client_requests time_draft_client_requests_workspace_id_draft_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_client_requests"
    ADD CONSTRAINT "time_draft_client_requests_workspace_id_draft_id_fkey" FOREIGN KEY ("workspace_id", "draft_id") REFERENCES "public"."time_drafts"("workspace_id", "id");


--
-- Name: time_draft_ops time_draft_ops_op_type_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_op_type_fkey" FOREIGN KEY ("op_type") REFERENCES "public"."time_draft_op_types"("op_type");


--
-- Name: time_draft_ops time_draft_ops_workspace_id_activity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_workspace_id_activity_id_fkey" FOREIGN KEY ("workspace_id", "activity_id") REFERENCES "public"."time_activity"("workspace_id", "id");


--
-- Name: time_draft_ops time_draft_ops_workspace_id_draft_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_workspace_id_draft_id_fkey" FOREIGN KEY ("workspace_id", "draft_id") REFERENCES "public"."time_drafts"("workspace_id", "id");


--
-- Name: time_draft_ops time_draft_ops_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_draft_ops"
    ADD CONSTRAINT "time_draft_ops_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_drafts time_drafts_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "public"."time_agent_grants"("grant_id") ON DELETE SET NULL;


--
-- Name: time_drafts time_drafts_workspace_id_agent_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_workspace_id_agent_member_id_fkey" FOREIGN KEY ("workspace_id", "agent_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_drafts time_drafts_workspace_id_decided_by_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_workspace_id_decided_by_member_id_fkey" FOREIGN KEY ("workspace_id", "decided_by_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_drafts time_drafts_workspace_id_sponsor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_workspace_id_sponsor_member_id_fkey" FOREIGN KEY ("workspace_id", "sponsor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_drafts time_drafts_workspace_id_supersedes_draft_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_drafts"
    ADD CONSTRAINT "time_drafts_workspace_id_supersedes_draft_id_fkey" FOREIGN KEY ("workspace_id", "supersedes_draft_id") REFERENCES "public"."time_drafts"("workspace_id", "id");


--
-- Name: time_focus_events time_focus_events_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_focus_events"
    ADD CONSTRAINT "time_focus_events_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."time_work_sessions"("id") ON DELETE SET NULL;


--
-- Name: time_focus_events time_focus_events_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_focus_events"
    ADD CONSTRAINT "time_focus_events_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_focus_events time_focus_events_workspace_id_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_focus_events"
    ADD CONSTRAINT "time_focus_events_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE SET NULL ("task_id");


--
-- Name: time_goal_directions time_goal_directions_direction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_directions"
    ADD CONSTRAINT "time_goal_directions_direction_id_fkey" FOREIGN KEY ("direction_id") REFERENCES "public"."time_directions"("id") ON DELETE CASCADE;


--
-- Name: time_goal_directions time_goal_directions_goal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_directions"
    ADD CONSTRAINT "time_goal_directions_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "public"."time_weekly_goals"("id") ON DELETE CASCADE;


--
-- Name: time_goal_tasks time_goal_tasks_goal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_tasks"
    ADD CONSTRAINT "time_goal_tasks_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "public"."time_weekly_goals"("id") ON DELETE CASCADE;


--
-- Name: time_goal_tasks time_goal_tasks_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_tasks"
    ADD CONSTRAINT "time_goal_tasks_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "public"."time_tasks"("id") ON DELETE CASCADE;


--
-- Name: time_goal_work_snapshots time_goal_work_snapshots_goal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_goal_work_snapshots"
    ADD CONSTRAINT "time_goal_work_snapshots_goal_id_fkey" FOREIGN KEY ("goal_id") REFERENCES "public"."time_weekly_goals"("id") ON DELETE CASCADE;


--
-- Name: time_labels time_labels_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_labels time_labels_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_labels time_labels_workspace_id_parent_label_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_workspace_id_parent_label_id_fkey" FOREIGN KEY ("workspace_id", "parent_label_id") REFERENCES "public"."time_labels"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_labels time_labels_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_labels time_labels_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_labels"
    ADD CONSTRAINT "time_labels_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_live_updates time_live_updates_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_live_updates"
    ADD CONSTRAINT "time_live_updates_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_member_settings time_member_settings_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_member_settings"
    ADD CONSTRAINT "time_member_settings_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_member_settings time_member_settings_workspace_id_default_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_member_settings"
    ADD CONSTRAINT "time_member_settings_workspace_id_default_team_id_fkey" FOREIGN KEY ("workspace_id", "default_team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_member_settings time_member_settings_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_member_settings"
    ADD CONSTRAINT "time_member_settings_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_member_settings time_member_settings_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_member_settings"
    ADD CONSTRAINT "time_member_settings_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_members time_members_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


--
-- Name: time_members time_members_person_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_person_id_fkey" FOREIGN KEY ("person_id") REFERENCES "public"."persons"("id") ON DELETE SET NULL;


--
-- Name: time_members time_members_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_members time_members_workspace_id_deactivated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_deactivated_by_fkey" FOREIGN KEY ("workspace_id", "deactivated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_members time_members_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id");


--
-- Name: time_members time_members_workspace_id_sponsor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_sponsor_member_id_fkey" FOREIGN KEY ("workspace_id", "sponsor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_members time_members_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_members"
    ADD CONSTRAINT "time_members_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_notification_deliveries time_notification_deliveries_digest_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_deliveries"
    ADD CONSTRAINT "time_notification_deliveries_digest_id_fkey" FOREIGN KEY ("digest_id") REFERENCES "public"."notification_digests"("id") ON DELETE SET NULL;


--
-- Name: time_notification_deliveries time_notification_deliveries_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_deliveries"
    ADD CONSTRAINT "time_notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "public"."time_notifications"("id") ON DELETE CASCADE;


--
-- Name: time_notification_prefs time_notification_prefs_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notification_prefs"
    ADD CONSTRAINT "time_notification_prefs_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_notifications time_notifications_type_category_entity_type_class_priorit_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notifications"
    ADD CONSTRAINT "time_notifications_type_category_entity_type_class_priorit_fkey" FOREIGN KEY ("type", "category", "entity_type", "class", "priority") REFERENCES "public"."time_notification_types"("type", "category", "entity_type", "class", "priority");


--
-- Name: time_notifications time_notifications_workspace_id_recipient_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_notifications"
    ADD CONSTRAINT "time_notifications_workspace_id_recipient_member_id_fkey" FOREIGN KEY ("workspace_id", "recipient_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_plan_create_requests time_plan_create_requests_workspace_id_actor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plan_create_requests"
    ADD CONSTRAINT "time_plan_create_requests_workspace_id_actor_member_id_fkey" FOREIGN KEY ("workspace_id", "actor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_planner_preferences time_planner_preferences_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_planner_preferences"
    ADD CONSTRAINT "time_planner_preferences_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_planner_preferences time_planner_preferences_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_planner_preferences"
    ADD CONSTRAINT "time_planner_preferences_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_planner_preferences time_planner_preferences_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_planner_preferences"
    ADD CONSTRAINT "time_planner_preferences_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_plans time_plans_series_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_series_fk" FOREIGN KEY ("workspace_id", "series_id") REFERENCES "public"."time_recurrence_series"("workspace_id", "id");


--
-- Name: time_plans time_plans_workspace_id_closed_by_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_workspace_id_closed_by_event_id_fkey" FOREIGN KEY ("workspace_id", "closed_by_event_id") REFERENCES "public"."time_activity"("workspace_id", "id");


--
-- Name: time_plans time_plans_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_plans time_plans_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_plans time_plans_workspace_id_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_plans time_plans_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_plans time_plans_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_plans"
    ADD CONSTRAINT "time_plans_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_projects time_project_lead_member; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_project_lead_member" FOREIGN KEY ("workspace_id", "lead_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_projects time_project_leading_link; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_project_leading_link" FOREIGN KEY ("workspace_id", "id", "lead_team_id") REFERENCES "public"."time_project_teams"("workspace_id", "project_id", "team_id") DEFERRABLE INITIALLY DEFERRED;


--
-- Name: time_project_teams time_project_teams_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_project_teams"
    ADD CONSTRAINT "time_project_teams_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_project_teams time_project_teams_workspace_id_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_project_teams"
    ADD CONSTRAINT "time_project_teams_workspace_id_project_id_fkey" FOREIGN KEY ("workspace_id", "project_id") REFERENCES "public"."time_projects"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_project_teams time_project_teams_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_project_teams"
    ADD CONSTRAINT "time_project_teams_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id") ON DELETE RESTRICT;


--
-- Name: time_projects time_projects_created_by_catalog; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_projects_created_by_catalog" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_projects time_projects_updated_by_catalog; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_projects"
    ADD CONSTRAINT "time_projects_updated_by_catalog" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_recurrence_exceptions time_recurrence_exceptions_workspace_id_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_exceptions"
    ADD CONSTRAINT "time_recurrence_exceptions_workspace_id_series_id_fkey" FOREIGN KEY ("workspace_id", "series_id") REFERENCES "public"."time_recurrence_series"("workspace_id", "id");


--
-- Name: time_recurrence_requests time_recurrence_requests_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_requests"
    ADD CONSTRAINT "time_recurrence_requests_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_recurrence_requests time_recurrence_requests_workspace_id_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_requests"
    ADD CONSTRAINT "time_recurrence_requests_workspace_id_series_id_fkey" FOREIGN KEY ("workspace_id", "series_id") REFERENCES "public"."time_recurrence_series"("workspace_id", "id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_project_id_direction_i_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_project_id_direction_i_fkey" FOREIGN KEY ("workspace_id", "project_id", "direction_id") REFERENCES "public"."time_directions"("workspace_id", "project_id", "id") ON DELETE SET NULL ("direction_id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_project_id_fkey" FOREIGN KEY ("workspace_id", "project_id") REFERENCES "public"."time_projects"("workspace_id", "id") ON DELETE SET NULL ("project_id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_split_from_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_split_from_series_id_fkey" FOREIGN KEY ("workspace_id", "split_from_series_id") REFERENCES "public"."time_recurrence_series"("workspace_id", "id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_recurrence_series time_recurrence_series_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_recurrence_series"
    ADD CONSTRAINT "time_recurrence_series_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_strategy_counters time_strategy_counters_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_strategy_counters"
    ADD CONSTRAINT "time_strategy_counters_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_strategy_settings time_strategy_settings_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_strategy_settings"
    ADD CONSTRAINT "time_strategy_settings_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_strategy_settings time_strategy_settings_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_strategy_settings"
    ADD CONSTRAINT "time_strategy_settings_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_strategy_settings time_strategy_settings_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_strategy_settings"
    ADD CONSTRAINT "time_strategy_settings_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_task_batch_entries time_task_batch_entries_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_entries"
    ADD CONSTRAINT "time_task_batch_entries_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."time_task_batches"("id") ON DELETE CASCADE;


--
-- Name: time_task_batch_families time_task_batch_families_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_families"
    ADD CONSTRAINT "time_task_batch_families_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."time_task_batches"("id") ON DELETE CASCADE;


--
-- Name: time_task_batch_labels time_task_batch_labels_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_labels"
    ADD CONSTRAINT "time_task_batch_labels_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."time_task_batches"("id") ON DELETE CASCADE;


--
-- Name: time_task_batch_project_links time_task_batch_project_links_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batch_project_links"
    ADD CONSTRAINT "time_task_batch_project_links_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "public"."time_task_batches"("id") ON DELETE CASCADE;


--
-- Name: time_task_batches time_task_batches_workspace_id_actor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batches"
    ADD CONSTRAINT "time_task_batches_workspace_id_actor_member_id_fkey" FOREIGN KEY ("workspace_id", "actor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_task_batches time_task_batches_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_batches"
    ADD CONSTRAINT "time_task_batches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_task_completion_entries time_task_completion_entries_completion_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completion_entries"
    ADD CONSTRAINT "time_task_completion_entries_completion_id_fkey" FOREIGN KEY ("completion_id") REFERENCES "public"."time_task_completions"("id") ON DELETE CASCADE;


--
-- Name: time_task_completions time_task_completions_workspace_id_actor_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completions"
    ADD CONSTRAINT "time_task_completions_workspace_id_actor_member_id_fkey" FOREIGN KEY ("workspace_id", "actor_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_task_completions time_task_completions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completions"
    ADD CONSTRAINT "time_task_completions_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_task_completions time_task_completions_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_completions"
    ADD CONSTRAINT "time_task_completions_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_task_create_requests time_task_create_requests_workspace_id_creator_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_create_requests"
    ADD CONSTRAINT "time_task_create_requests_workspace_id_creator_member_id_fkey" FOREIGN KEY ("workspace_id", "creator_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_task_create_requests time_task_create_requests_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_create_requests"
    ADD CONSTRAINT "time_task_create_requests_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_task_identifiers time_task_identifiers_workspace_id_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_identifiers"
    ADD CONSTRAINT "time_task_identifiers_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_task_identifiers time_task_identifiers_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_identifiers"
    ADD CONSTRAINT "time_task_identifiers_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_task_labels time_task_labels_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_labels"
    ADD CONSTRAINT "time_task_labels_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_task_labels time_task_labels_workspace_id_label_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_labels"
    ADD CONSTRAINT "time_task_labels_workspace_id_label_id_fkey" FOREIGN KEY ("workspace_id", "label_id") REFERENCES "public"."time_labels"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_task_labels time_task_labels_workspace_id_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_labels"
    ADD CONSTRAINT "time_task_labels_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_task_relation_locks time_task_relation_locks_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relation_locks"
    ADD CONSTRAINT "time_task_relation_locks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id") ON DELETE CASCADE;


--
-- Name: time_task_relations time_task_relations_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relations"
    ADD CONSTRAINT "time_task_relations_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_task_relations time_task_relations_workspace_id_related_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relations"
    ADD CONSTRAINT "time_task_relations_workspace_id_related_task_id_fkey" FOREIGN KEY ("workspace_id", "related_task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_task_relations time_task_relations_workspace_id_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relations"
    ADD CONSTRAINT "time_task_relations_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE CASCADE;


--
-- Name: time_task_relations time_task_relations_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_task_relations"
    ADD CONSTRAINT "time_task_relations_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_assignee_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_assignee_fk" FOREIGN KEY ("workspace_id", "assignee_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_author_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_author_fk" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_creator_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_creator_fk" FOREIGN KEY ("workspace_id", "creator_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_delegate_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_delegate_fk" FOREIGN KEY ("workspace_id", "delegate_member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_direction_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_direction_fk" FOREIGN KEY ("workspace_id", "project_id", "direction_id") REFERENCES "public"."time_directions"("workspace_id", "project_id", "id") ON DELETE RESTRICT DEFERRABLE;


--
-- Name: time_tasks time_tasks_editor_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_editor_fk" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_parent_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_parent_fk" FOREIGN KEY ("workspace_id", "team_id", "parent_task_id") REFERENCES "public"."time_tasks"("workspace_id", "team_id", "id") DEFERRABLE INITIALLY DEFERRED;


--
-- Name: time_tasks time_tasks_project_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_project_fk" FOREIGN KEY ("workspace_id", "project_id") REFERENCES "public"."time_projects"("workspace_id", "id") ON DELETE RESTRICT;


--
-- Name: time_tasks time_tasks_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_scope_fk" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_tasks time_tasks_state_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_state_fk" FOREIGN KEY ("workspace_id", "team_id", "state_id") REFERENCES "public"."time_workflow_states"("workspace_id", "team_id", "id");


--
-- Name: time_tasks time_tasks_workspace_id_source_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tasks"
    ADD CONSTRAINT "time_tasks_workspace_id_source_series_id_fkey" FOREIGN KEY ("workspace_id", "source_series_id") REFERENCES "public"."time_recurrence_series"("workspace_id", "id");


--
-- Name: time_team_key_history time_team_key_history_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_key_history"
    ADD CONSTRAINT "time_team_key_history_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_team_members time_team_members_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_members"
    ADD CONSTRAINT "time_team_members_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_team_members time_team_members_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_members"
    ADD CONSTRAINT "time_team_members_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_team_members time_team_members_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_members"
    ADD CONSTRAINT "time_team_members_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_team_members time_team_members_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_team_members"
    ADD CONSTRAINT "time_team_members_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_teams time_teams_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_teams time_teams_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."time_workspaces"("id");


--
-- Name: time_teams time_teams_workspace_id_parent_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_workspace_id_parent_team_id_fkey" FOREIGN KEY ("workspace_id", "parent_team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_teams time_teams_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_teams"
    ADD CONSTRAINT "time_teams_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_timer_state time_timer_state_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_timer_state"
    ADD CONSTRAINT "time_timer_state_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_timer_state time_timer_state_workspace_id_member_id_primary_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_timer_state"
    ADD CONSTRAINT "time_timer_state_workspace_id_member_id_primary_session_id_fkey" FOREIGN KEY ("workspace_id", "member_id", "primary_session_id") REFERENCES "public"."time_work_sessions"("workspace_id", "member_id", "id");


--
-- Name: time_tracking_requests time_tracking_requests_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_tracking_requests"
    ADD CONSTRAINT "time_tracking_requests_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_weekly_goals time_weekly_goals_continued_from_goal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_weekly_goals_continued_from_goal_id_fkey" FOREIGN KEY ("continued_from_goal_id") REFERENCES "public"."time_weekly_goals"("id") ON DELETE SET NULL;


--
-- Name: time_weekly_goals time_weekly_goals_created_by_catalog; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_weekly_goals_created_by_catalog" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_weekly_goals time_weekly_goals_updated_by_catalog; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_weekly_goals"
    ADD CONSTRAINT "time_weekly_goals_updated_by_catalog" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_work_intervals time_work_intervals_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_intervals"
    ADD CONSTRAINT "time_work_intervals_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_work_intervals time_work_intervals_workspace_id_member_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_intervals"
    ADD CONSTRAINT "time_work_intervals_workspace_id_member_id_session_id_fkey" FOREIGN KEY ("workspace_id", "member_id", "session_id") REFERENCES "public"."time_work_sessions"("workspace_id", "member_id", "id") ON DELETE CASCADE;


--
-- Name: time_work_intervals time_work_intervals_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_intervals"
    ADD CONSTRAINT "time_work_intervals_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_work_sessions time_work_sessions_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "public"."time_plans"("id") ON DELETE SET NULL;


--
-- Name: time_work_sessions time_work_sessions_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_work_sessions time_work_sessions_workspace_id_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_workspace_id_member_id_fkey" FOREIGN KEY ("workspace_id", "member_id") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_work_sessions time_work_sessions_workspace_id_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_workspace_id_task_id_fkey" FOREIGN KEY ("workspace_id", "task_id") REFERENCES "public"."time_tasks"("workspace_id", "id") ON DELETE SET NULL ("task_id");


--
-- Name: time_work_sessions time_work_sessions_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_work_sessions"
    ADD CONSTRAINT "time_work_sessions_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_workflow_states time_workflow_states_workspace_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workflow_states"
    ADD CONSTRAINT "time_workflow_states_workspace_id_created_by_fkey" FOREIGN KEY ("workspace_id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_workflow_states time_workflow_states_workspace_id_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workflow_states"
    ADD CONSTRAINT "time_workflow_states_workspace_id_team_id_fkey" FOREIGN KEY ("workspace_id", "team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_workflow_states time_workflow_states_workspace_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workflow_states"
    ADD CONSTRAINT "time_workflow_states_workspace_id_updated_by_fkey" FOREIGN KEY ("workspace_id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_workspaces time_workspaces_id_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workspaces"
    ADD CONSTRAINT "time_workspaces_id_created_by_fkey" FOREIGN KEY ("id", "created_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: time_workspaces time_workspaces_id_default_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workspaces"
    ADD CONSTRAINT "time_workspaces_id_default_team_id_fkey" FOREIGN KEY ("id", "default_team_id") REFERENCES "public"."time_teams"("workspace_id", "id");


--
-- Name: time_workspaces time_workspaces_id_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."time_workspaces"
    ADD CONSTRAINT "time_workspaces_id_updated_by_fkey" FOREIGN KEY ("id", "updated_by") REFERENCES "public"."time_members"("workspace_id", "id");


--
-- Name: user_preferences user_preferences_auth_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "public"."user_preferences"
    ADD CONSTRAINT "user_preferences_auth_user_id_fkey" FOREIGN KEY ("auth_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--
