CREATE TABLE public.time_calendar_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  provider text NOT NULL DEFAULT 'google' CHECK (provider = 'google'),
  provider_account_id text NOT NULL CHECK (char_length(provider_account_id) BETWEEN 1 AND 255),
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 500),
  access_mode text NOT NULL CHECK (access_mode IN ('read_only','read_write')),
  granted_scopes text[] NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','delayed','error','needs_reauth',
    'insufficient_scope','blocked_by_admin','suspended','paused','disconnected')),
  status_detail text CHECK (status_detail ~ '^[a-zA-Z0-9_]{1,80}$'),
  connected_at timestamptz NOT NULL DEFAULT now(),
  paused_at timestamptz,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  calendar_list_sync_token text,
  last_calendar_list_at timestamptz,
  worker_id uuid,
  lease_expires_at timestamptz,
  settings jsonb NOT NULL DEFAULT '{"export_default":"meetings","export_title_mode":"generic","agent_read":"busy","backfill_days":14,"export_horizon_days":30,"import_declined":false}',
  UNIQUE (workspace_id,provider,provider_account_id),
  UNIQUE (workspace_id,member_id,id),
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  CHECK ((worker_id IS NULL) = (lease_expires_at IS NULL)),
  CHECK (jsonb_typeof(settings) = 'object')
);
CREATE INDEX time_calendar_accounts_due ON public.time_calendar_accounts(next_attempt_at)
  WHERE status IN ('active','delayed','error');

CREATE TABLE public.time_calendar_credentials (
  account_id uuid PRIMARY KEY REFERENCES public.time_calendar_accounts(id) ON DELETE CASCADE,
  refresh_token_enc text NOT NULL CHECK (char_length(refresh_token_enc) BETWEEN 24 AND 32768),
  key_version integer NOT NULL CHECK (key_version > 0),
  enc_nonce text NOT NULL CHECK (char_length(enc_nonce) BETWEEN 16 AND 64),
  issued_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.time_calendar_oauth_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash text NOT NULL UNIQUE CHECK (state_hash ~ '^[a-f0-9]{64}$'),
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  auth_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL,
  pkce_verifier text CHECK (pkce_verifier ~ '^[a-zA-Z0-9._~-]{43,128}$'),
  access_mode text NOT NULL CHECK (access_mode IN ('read_only','read_write')),
  account_id uuid,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  consumed_at timestamptz,
  FOREIGN KEY (workspace_id,member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,member_id,account_id) REFERENCES public.time_calendar_accounts(workspace_id,member_id,id)
    ON DELETE CASCADE,
  CHECK ((consumed_at IS NULL) = (pkce_verifier IS NOT NULL))
);
CREATE INDEX time_calendar_oauth_states_expiry ON public.time_calendar_oauth_states(expires_at);

CREATE TABLE public.time_calendar_calendars (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  provider_calendar_id text NOT NULL CHECK (char_length(provider_calendar_id) BETWEEN 1 AND 1024),
  summary text NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 500),
  color_index smallint NOT NULL DEFAULT 0 CHECK (color_index BETWEEN 0 AND 4),
  time_zone text,
  access_role text NOT NULL CHECK (access_role IN ('owner','writer','reader','free_busy_reader')),
  is_primary boolean NOT NULL DEFAULT false,
  is_reference boolean NOT NULL DEFAULT false,
  read_enabled boolean NOT NULL DEFAULT false,
  is_destination boolean NOT NULL DEFAULT false,
  team_id uuid NOT NULL,
  share_mode text NOT NULL DEFAULT 'private' CHECK (share_mode IN ('private','busy','details')),
  remind_for_imported boolean NOT NULL DEFAULT true,
  visible_in_view boolean NOT NULL DEFAULT true,
  sync_token text,
  page_token text,
  full_sync_time_min timestamptz,
  window_from date,
  window_to date,
  last_full_sync_at timestamptz,
  last_incremental_at timestamptz,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','unavailable','removed')),
  UNIQUE (account_id,provider_calendar_id),
  UNIQUE (workspace_id,member_id,id),
  UNIQUE (account_id,id),
  FOREIGN KEY (workspace_id,member_id,account_id) REFERENCES public.time_calendar_accounts(workspace_id,member_id,id)
    ON DELETE CASCADE,
  FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
  CHECK (NOT is_destination OR (read_enabled AND access_role IN ('owner','writer') AND state = 'active')),
  CHECK (window_from <= window_to)
);
CREATE UNIQUE INDEX time_calendar_one_destination ON public.time_calendar_calendars(account_id) WHERE is_destination;

ALTER TABLE public.time_calendar_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_calendar_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_calendar_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_calendar_calendars ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.time_calendar_accounts,public.time_calendar_credentials,public.time_calendar_oauth_states,
  public.time_calendar_calendars FROM PUBLIC,anon,authenticated,service_role;
