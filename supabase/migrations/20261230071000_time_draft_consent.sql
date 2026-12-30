-- A proposal token is reusable in a different consented team. Use the team
-- recorded at creation so token rotation does not alter idempotency.
CREATE TABLE public.time_draft_client_requests (
  draft_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  agent_member_id uuid NOT NULL,
  consented_team_id uuid,
  client_token text NOT NULL CHECK (char_length(client_token) BETWEEN 1 AND 64),
  CONSTRAINT time_draft_client_request_scope UNIQUE NULLS NOT DISTINCT (agent_member_id,consented_team_id,client_token),
  FOREIGN KEY (workspace_id,draft_id) REFERENCES public.time_drafts(workspace_id,id),
  FOREIGN KEY (workspace_id,agent_member_id) REFERENCES public.time_members(workspace_id,id),
  FOREIGN KEY (workspace_id,consented_team_id) REFERENCES public.time_teams(workspace_id,id)
);
INSERT INTO public.time_draft_client_requests (draft_id,workspace_id,agent_member_id,consented_team_id,client_token)
SELECT d.id,d.workspace_id,d.agent_member_id,g.consented_team_id,d.client_token FROM public.time_drafts d
LEFT JOIN public.time_agent_grants g ON g.grant_id = d.grant_id WHERE d.client_token IS NOT NULL;
ALTER TABLE public.time_drafts DROP CONSTRAINT time_drafts_agent_member_id_client_token_key;
ALTER TABLE public.time_draft_client_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_draft_client_requests FROM PUBLIC,anon,authenticated,service_role;

-- Deleted work intervals are private to the owner, even on a shared team.
UPDATE public.time_draft_op_types SET enabled = false WHERE op_type = 'interval.restore';
