GRANT SELECT ON public.time_labels,public.time_task_labels,public.time_task_relations TO authenticated;

DROP POLICY IF EXISTS time_labels_read ON public.time_labels;
CREATE POLICY time_labels_read ON public.time_labels FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_label(id)));

DROP POLICY IF EXISTS time_task_labels_read ON public.time_task_labels;
CREATE POLICY time_task_labels_read ON public.time_task_labels FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_task(task_id)) AND (SELECT public.time_can_read_label(label_id)));

DROP POLICY IF EXISTS time_task_relations_read ON public.time_task_relations;
CREATE POLICY time_task_relations_read ON public.time_task_relations FOR SELECT TO authenticated
  USING ((SELECT public.time_can_read_live_task(task_id)) AND (SELECT public.time_can_read_live_task(related_task_id)));

DROP POLICY IF EXISTS time_activity_label_read ON public.time_activity;
CREATE POLICY time_activity_label_read ON public.time_activity FOR SELECT TO authenticated
  USING (entity_type = 'label' AND (SELECT public.time_can_read_label(entity_id)));
