-- Team-scoped statuses. Task foreign keys can reference the composite key
-- without ever permitting a state from a different team or workspace.
CREATE TABLE public.time_workflow_states (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  team_id uuid NOT NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  type text NOT NULL CHECK (type IN ('triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled')),
  color text NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  position integer NOT NULL CHECK (position >= 0),
  is_type_default boolean NOT NULL DEFAULT false,
  is_duplicate_state boolean NOT NULL DEFAULT false CHECK (NOT is_duplicate_state OR type = 'canceled'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  updated_by uuid,
  revision integer NOT NULL DEFAULT 1,
  UNIQUE (workspace_id, team_id, id),
  UNIQUE (team_id, name),
  FOREIGN KEY (workspace_id, team_id) REFERENCES public.time_teams(workspace_id, id),
  FOREIGN KEY (workspace_id, created_by) REFERENCES public.time_members(workspace_id, id),
  FOREIGN KEY (workspace_id, updated_by) REFERENCES public.time_members(workspace_id, id)
);

CREATE UNIQUE INDEX time_workflow_default_per_type
  ON public.time_workflow_states(team_id, type) WHERE is_type_default;
CREATE UNIQUE INDEX time_workflow_duplicate_per_team
  ON public.time_workflow_states(team_id) WHERE is_duplicate_state;

ALTER TABLE public.time_workflow_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_workflow_states FROM PUBLIC, anon, authenticated;
