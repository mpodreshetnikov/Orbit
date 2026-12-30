BEGIN;
SELECT no_plan();
CREATE FUNCTION pg_temp.wex(label text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT md5('time-report-export-test-' || label)::uuid
$$;
CREATE FUNCTION pg_temp.wex_login(label text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.wex('user-' || label),
    'email','wex-' || label || '@example.test','role','authenticated')::text,true)
$$;
INSERT INTO auth.users(id,email,aud,role)
SELECT pg_temp.wex('user-' || label),'wex-' || label || '@example.test','authenticated','authenticated' FROM unnest(ARRAY['owner','peer']) label;
INSERT INTO public.allowed_users(auth_user_id,email)
SELECT id,email FROM auth.users WHERE id IN (pg_temp.wex('user-owner'),pg_temp.wex('user-peer'));
INSERT INTO public.time_workspaces(id,slug,name,mode,auto_join_all_teams)
VALUES (pg_temp.wex('ws'),'time-export-test','Export test','organization',false);
INSERT INTO public.time_members(id,workspace_id,auth_user_id,email,display_name,handle,role)
SELECT pg_temp.wex(label),pg_temp.wex('ws'),pg_temp.wex('user-' || label),'wex-' || label || '@example.test',
  initcap(label),'wex-' || label,CASE WHEN label = 'owner' THEN 'owner' ELSE 'member' END FROM unnest(ARRAY['owner','peer']) label;

SET LOCAL ROLE authenticated;
SELECT pg_temp.wex_login('owner');
SELECT public.time_audit_report_export(pg_temp.wex('ws'),'2028-01-01','2028-02-01','{"sources":["manual"],"time_zone":"UTC"}','csv',12);
SELECT ok((SELECT actor_member_id = pg_temp.wex('owner') AND entity_id = pg_temp.wex('owner') AND changes = '[]'
  AND context @> '{"format":"csv","row_count":12,"filter":{"sources":["manual"]}}' FROM public.time_activity
  WHERE workspace_id = pg_temp.wex('ws') AND event_type = 'report.exported'), 'export audit records metadata under the caller’s identity');
SELECT throws_ok(format('SELECT public.time_audit_report_export(%L,%L,%L,%L,%L,1)',pg_temp.wex('ws'),'2028-01-01','2028-02-01',
  '{"title":"Do not record titles"}','csv'),'22023',NULL,'only known filter metadata is accepted');
SELECT throws_ok(format('SELECT public.time_audit_report_export(%L,%L,%L,%L,%L,50001)',pg_temp.wex('ws'),'2028-01-01','2028-02-01',
  '{}','pdf'),'22023',NULL,'oversized synchronous exports cannot be audited as completed');
SELECT pg_temp.wex_login('peer');
SELECT is((SELECT count(*) FROM public.time_activity WHERE workspace_id = pg_temp.wex('ws') AND event_type = 'report.exported'),0::bigint,
  'another member cannot browse an export’s captured filter choices');
SELECT * FROM finish();
ROLLBACK;
