-- Time access boundary. New tables deny access until deploy installs read policies
-- and RPCs. The allowlist grants entry to Orbit, never membership in a workspace.
CREATE TABLE public.time_workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{3,40}$'),
  name text NOT NULL CHECK (btrim(name) <> ''),
  description text,
  color_index smallint NOT NULL DEFAULT 0 CHECK (color_index BETWEEN 0 AND 4),
  icon text,
  mode text NOT NULL DEFAULT 'family' CHECK (mode IN ('family', 'organization')),
  time_zone text NOT NULL DEFAULT 'UTC',
  default_locale text NOT NULL DEFAULT 'ru' CHECK (default_locale IN ('ru', 'en')),
  week_start smallint NOT NULL DEFAULT 1 CHECK (week_start = 1),
  invitations_enabled boolean NOT NULL DEFAULT false,
  invite_policy text NOT NULL DEFAULT 'admins' CHECK (invite_policy IN ('admins', 'members')),
  team_creation_policy text NOT NULL DEFAULT 'admins' CHECK (team_creation_policy IN ('admins', 'members')),
  guest_access_enabled boolean NOT NULL DEFAULT false,
  auto_join_all_teams boolean NOT NULL DEFAULT true,
  member_time_visibility text NOT NULL DEFAULT 'everyone'
    CHECK (member_time_visibility IN ('everyone', 'self_and_admins')),
  default_team_id uuid,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  revision integer NOT NULL DEFAULT 1,
  CHECK (mode <> 'family' OR (
    NOT invitations_enabled AND NOT guest_access_enabled AND auto_join_all_teams
    AND invite_policy = 'admins' AND team_creation_policy = 'admins'
  ))
);
CREATE UNIQUE INDEX time_one_family ON public.time_workspaces (mode)
  WHERE mode = 'family' AND deleted_at IS NULL;

CREATE TABLE public.time_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id),
  kind text NOT NULL DEFAULT 'human' CHECK (kind IN ('human', 'agent')),
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'guest', 'agent')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deactivated')),
  deactivated_at timestamptz,
  deactivated_by uuid,
  deactivation_reason text,
  display_name text NOT NULL CHECK (btrim(display_name) <> ''),
  handle text NOT NULL CHECK (handle ~ '^[a-z0-9._-]{2,32}$'),
  avatar_url text,
  origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'invitation', 'agent', 'migration')),
  email text CHECK (email = lower(btrim(email)) AND email <> ''),
  auth_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  person_id uuid REFERENCES public.persons(id) ON DELETE SET NULL,
  agent_client_id text,
  sponsor_member_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, handle),
  UNIQUE (workspace_id, email),
  UNIQUE (workspace_id, auth_user_id),
  UNIQUE (workspace_id, person_id),
  UNIQUE (workspace_id, agent_client_id, sponsor_member_id),
  FOREIGN KEY (workspace_id, sponsor_member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, deactivated_by) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members(workspace_id, id),
  CHECK ((kind = 'agent') = (role = 'agent')),
  CHECK ((kind = 'agent') = (origin = 'agent')),
  CHECK (CASE kind WHEN 'human' THEN
    email IS NOT NULL AND agent_client_id IS NULL AND sponsor_member_id IS NULL
  ELSE
    email IS NULL AND auth_user_id IS NULL AND person_id IS NULL
    AND agent_client_id IS NOT NULL AND sponsor_member_id IS NOT NULL
  END)
);
CREATE INDEX time_members_by_user ON public.time_members(auth_user_id) WHERE auth_user_id IS NOT NULL;

CREATE TABLE public.time_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id),
  key text NOT NULL CHECK (key ~ '^[A-Z]{2,5}$' AND key NOT IN ('ADR', 'PRJ', 'INI')),
  name text NOT NULL CHECK (btrim(name) <> ''),
  description text,
  icon text,
  color_index smallint NOT NULL DEFAULT 0 CHECK (color_index BETWEEN 0 AND 4),
  is_private boolean NOT NULL DEFAULT false,
  parent_team_id uuid,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamptz,
  next_task_number integer NOT NULL DEFAULT 1 CHECK (next_task_number >= 1),
  estimate_unit text NOT NULL DEFAULT 'minutes'
    CHECK (estimate_unit IN ('minutes', 'points_linear', 'points_fibonacci', 'points_tshirt')),
  subtask_max_depth smallint NOT NULL DEFAULT 1 CHECK (subtask_max_depth BETWEEN 1 AND 8),
  subtask_close_policy text NOT NULL DEFAULT 'ask' CHECK (subtask_close_policy IN ('ask', 'cascade', 'none')),
  auto_complete_parent boolean NOT NULL DEFAULT false,
  auto_start_on_timer boolean NOT NULL DEFAULT true,
  auto_archive_after_days integer CHECK (auto_archive_after_days > 0),
  triage_enabled boolean NOT NULL DEFAULT false,
  time_zone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, key),
  FOREIGN KEY (workspace_id, parent_team_id) REFERENCES public.time_teams(workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members(workspace_id, id)
);
ALTER TABLE public.time_workspaces
  ADD FOREIGN KEY (id, default_team_id) REFERENCES public.time_teams(workspace_id, id),
  ADD FOREIGN KEY (id, created_by) REFERENCES public.time_members(workspace_id, id),
  ADD FOREIGN KEY (id, updated_by) REFERENCES public.time_members(workspace_id, id);

CREATE TABLE public.time_team_key_history (
  workspace_id uuid NOT NULL,
  key text NOT NULL CHECK (key ~ '^[A-Z]{2,5}$' AND key NOT IN ('ADR', 'PRJ', 'INI')),
  team_id uuid NOT NULL,
  active_from timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  PRIMARY KEY (workspace_id, key),
  FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams(workspace_id, id)
);
CREATE UNIQUE INDEX time_current_team_key ON public.time_team_key_history(team_id) WHERE retired_at IS NULL;

CREATE TABLE public.time_team_members (
  team_id uuid NOT NULL,
  member_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  team_role text NOT NULL DEFAULT 'member' CHECK (team_role IN ('team_admin', 'member')),
  joined_via text NOT NULL DEFAULT 'added'
    CHECK (joined_via IN ('auto', 'self', 'added', 'invitation', 'break_glass')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (team_id, member_id),
  FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams(workspace_id, id),
  FOREIGN KEY (workspace_id, member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members(workspace_id, id)
);
CREATE INDEX time_team_members_by_member ON public.time_team_members(member_id, team_id);

CREATE TABLE public.time_member_settings (
  member_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  time_zone text,
  closed_on_top boolean NOT NULL DEFAULT false,
  show_time_tracking boolean NOT NULL DEFAULT true,
  default_team_id uuid,
  prefs jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(prefs) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  revision integer NOT NULL DEFAULT 1,
  FOREIGN KEY (workspace_id, member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, default_team_id) REFERENCES public.time_teams(workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members(workspace_id, id)
);

CREATE TABLE public.time_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES public.time_workspaces(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_member_id uuid,
  actor_kind text NOT NULL CHECK (actor_kind IN ('human', 'agent', 'system')),
  via text NOT NULL CHECK (via IN ('web', 'mcp', 'system', 'calendar_sync', 'migration', 'allowlist_sync', 'db')),
  action text NOT NULL,
  target_type text NOT NULL,
  target_id uuid,
  before jsonb,
  after jsonb,
  draft_id uuid,
  request_id uuid NOT NULL DEFAULT gen_random_uuid(),
  FOREIGN KEY (workspace_id, actor_member_id) REFERENCES public.time_members(workspace_id, id)
);
CREATE INDEX time_audit_events_by_workspace ON public.time_audit_events(workspace_id, occurred_at DESC);

-- Match the signed actor to a live Orbit grant. Never copy tokens into Time.
CREATE TABLE public.time_agent_grants (
  grant_id uuid PRIMARY KEY REFERENCES public.mcp_oauth_grants(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  agent_member_id uuid NOT NULL,
  sponsor_member_id uuid NOT NULL,
  scopes text[] NOT NULL,
  registered_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by_member_id uuid,
  revoke_reason text,
  FOREIGN KEY (workspace_id, agent_member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, sponsor_member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, registered_by_member_id) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, revoked_by_member_id) REFERENCES public.time_members(workspace_id, id)
);

ALTER TABLE public.time_workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_team_key_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_member_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_agent_grants ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.time_workspaces, public.time_members, public.time_teams,
  public.time_team_key_history, public.time_team_members, public.time_member_settings,
  public.time_audit_events, public.time_agent_grants FROM PUBLIC, anon, authenticated;
