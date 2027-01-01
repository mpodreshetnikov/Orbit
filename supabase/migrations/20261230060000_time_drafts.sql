CREATE TABLE public.time_draft_op_types (
  op_type text PRIMARY KEY,
  domain text NOT NULL CHECK (domain IN ('task','plan','interval','session')),
  attention text NOT NULL CHECK (attention IN ('normal','attention')),
  personal boolean NOT NULL,
  needs_expected_revision boolean NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  CHECK (op_type LIKE domain || '.%')
);
INSERT INTO public.time_draft_op_types (op_type,domain,attention,personal,needs_expected_revision) VALUES
  ('task.create','task','normal',false,false),('task.update','task','normal',false,true),
  ('task.set_state','task','normal',false,true),('task.trash','task','attention',false,true),
  ('plan.create','plan','normal',true,false),('plan.update','plan','normal',true,true),('plan.move','plan','normal',true,true),
  ('plan.complete','plan','normal',true,true),('plan.cancel','plan','normal',true,true),('plan.delete','plan','attention',true,true),
  ('interval.create','interval','normal',true,false),('interval.update','interval','normal',true,true),
  ('interval.delete','interval','attention',true,true),('interval.restore','interval','normal',true,true),
  ('session.reassign','session','attention',true,true);

CREATE TABLE public.time_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  agent_member_id uuid NOT NULL,
  sponsor_member_id uuid NOT NULL,
  grant_id uuid REFERENCES public.time_agent_grants(grant_id) ON DELETE SET NULL,
  supersedes_draft_id uuid,
  title text NOT NULL CHECK (title ~ '[^[:space:]]' AND char_length(title) <= 120),
  rationale text CHECK (char_length(rationale) <= 2000),
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','stale','confirmed','rejected','expired','withdrawn')),
  status_reason text CHECK (status_reason IN ('human_rejected','ttl','agent_withdrew','superseded','scope_revoked')),
  attention text NOT NULL DEFAULT 'normal' CHECK (attention IN ('normal','attention')),
  ops_total integer NOT NULL CHECK (ops_total BETWEEN 1 AND 100),
  ops_applied integer NOT NULL DEFAULT 0 CHECK (ops_applied >= 0),
  ops_skipped integer NOT NULL DEFAULT 0 CHECK (ops_skipped >= 0),
  client_token text CHECK (char_length(client_token) BETWEEN 1 AND 64),
  payload_hash bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT (statement_timestamp() + interval '7 days'),
  decided_at timestamptz,
  decided_by_member_id uuid,
  decision_note text CHECK (char_length(decision_note) <= 1000),
  apply_group_id uuid UNIQUE,
  confirm_request_id uuid,
  confirm_preview_hash text,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  UNIQUE (workspace_id,id),
  UNIQUE (agent_member_id,client_token),
  FOREIGN KEY (workspace_id,agent_member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,sponsor_member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,decided_by_member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,supersedes_draft_id) REFERENCES public.time_drafts(workspace_id,id),
  CHECK (agent_member_id <> sponsor_member_id AND expires_at > created_at),
  CHECK ((status IN ('confirmed','rejected','expired','withdrawn')) = (decided_at IS NOT NULL)),
  CHECK ((status = 'confirmed') = (apply_group_id IS NOT NULL AND confirm_request_id IS NOT NULL
    AND confirm_preview_hash IS NOT NULL AND decided_by_member_id IS NOT NULL AND ops_applied + ops_skipped = ops_total))
);
CREATE INDEX time_drafts_sponsor ON public.time_drafts(workspace_id,sponsor_member_id,created_at DESC,id);
CREATE INDEX time_drafts_agent_created ON public.time_drafts(agent_member_id,created_at DESC);
CREATE INDEX time_drafts_pending ON public.time_drafts(workspace_id,expires_at) WHERE status IN ('proposed','stale');

CREATE TABLE public.time_draft_ops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 100),
  op_key text NOT NULL CHECK (op_key ~ '^[A-Za-z][A-Za-z0-9_-]{0,31}$'),
  op_type text NOT NULL REFERENCES public.time_draft_op_types(op_type),
  team_id uuid,
  target_id uuid,
  target_ref text,
  args jsonb NOT NULL CHECK (jsonb_typeof(args) = 'object' AND octet_length(args::text) <= 32768),
  expected_revision integer CHECK (expected_revision > 0),
  base_snapshot jsonb NOT NULL CHECK (jsonb_typeof(base_snapshot) = 'object'),
  depends_on text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','applied','skipped','stale','invalid')),
  error_code text,
  result jsonb CHECK (jsonb_typeof(result) = 'object'),
  applied_at timestamptz,
  activity_id uuid,
  UNIQUE (draft_id,seq),
  UNIQUE (draft_id,op_key),
  FOREIGN KEY (workspace_id,draft_id) REFERENCES public.time_drafts(workspace_id,id),
  FOREIGN KEY (workspace_id,team_id) REFERENCES public.time_teams(workspace_id,id),
  FOREIGN KEY (workspace_id,activity_id) REFERENCES public.time_activity(workspace_id,id),
  CHECK (target_id IS NULL OR target_ref IS NULL),
  CHECK ((status = 'applied') = (applied_at IS NOT NULL AND result IS NOT NULL))
);

-- Only the human confirmation transaction can set this context. Nested
-- domain RPCs continue to use the human's JWT for authorisation.
CREATE TABLE public.time_draft_apply_contexts (
  transaction_id xid8 PRIMARY KEY,
  workspace_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  agent_member_id uuid NOT NULL,
  confirmer_member_id uuid NOT NULL,
  group_id uuid NOT NULL,
  FOREIGN KEY (workspace_id,draft_id) REFERENCES public.time_drafts(workspace_id,id),
  FOREIGN KEY (workspace_id,agent_member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,confirmer_member_id) REFERENCES public.time_members(workspace_id,id)
);

ALTER TABLE public.time_draft_op_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_draft_ops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_draft_apply_contexts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_draft_op_types,public.time_drafts,public.time_draft_ops,public.time_draft_apply_contexts
  FROM PUBLIC,anon,authenticated,service_role;
