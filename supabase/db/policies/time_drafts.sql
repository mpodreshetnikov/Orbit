REVOKE ALL ON public.time_draft_op_types,public.time_drafts,public.time_draft_ops,public.time_draft_apply_contexts
  FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.time_draft_op_types,public.time_draft_ops TO authenticated;
GRANT SELECT (id,workspace_id,agent_member_id,sponsor_member_id,supersedes_draft_id,title,rationale,status,status_reason,
  attention,ops_total,ops_applied,ops_skipped,client_token,created_at,expires_at,decided_at,decided_by_member_id,
  decision_note,apply_group_id,revision) ON public.time_drafts TO authenticated;

DROP POLICY IF EXISTS time_draft_catalog_read ON public.time_draft_op_types;
CREATE POLICY time_draft_catalog_read ON public.time_draft_op_types FOR SELECT TO authenticated
  USING (enabled AND (EXISTS (SELECT FROM public.time_workspaces) OR EXISTS (SELECT FROM public.time_teams)));
DROP POLICY IF EXISTS time_drafts_read ON public.time_drafts;
CREATE POLICY time_drafts_read ON public.time_drafts FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_draft(id)));
DROP POLICY IF EXISTS time_draft_ops_read ON public.time_draft_ops;
CREATE POLICY time_draft_ops_read ON public.time_draft_ops FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_draft(draft_id)));
