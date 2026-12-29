INSERT INTO public.time_event_types
  (code, entity_type, owner_section, category, i18n_key, template_ru, template_en)
SELECT v.* FROM (VALUES
  ('project.trashed','project','S2','trash','time.activity.projectTrashed',
    'Проект «{title}» в корзине','Moved project “{title}” to trash'),
  ('project.restored','project','S2','trash','time.activity.projectRestored',
    'Проект «{title}» восстановлен','Restored project “{title}”'),
  ('direction.trashed','direction','S3','trash','time.activity.directionTrashed',
    'Направление «{title}» в корзине','Moved direction “{title}” to trash'),
  ('direction.restored','direction','S3','trash','time.activity.directionRestored',
    'Направление «{title}» восстановлено','Restored direction “{title}”'),
  ('goal.trashed','goal','S4','trash','time.activity.goalTrashed',
    'Цель «{title}» в корзине','Moved goal “{title}” to trash'),
  ('goal.restored','goal','S4','trash','time.activity.goalRestored',
    'Цель «{title}» восстановлена','Restored goal “{title}”'),
  ('goal.purged','goal','S4','trash','time.activity.goalPurged',
    'Цель «{title}» удалена навсегда','Permanently deleted goal “{title}”')
) AS v(code, entity_type, owner_section, category, i18n_key, template_ru, template_en)
WHERE NOT EXISTS (SELECT FROM public.time_event_types actual WHERE actual.code = v.code);

ALTER TABLE public.time_task_activity_contexts DROP CONSTRAINT time_task_activity_contexts_group_kind_check;
ALTER TABLE public.time_task_activity_contexts ADD CONSTRAINT time_task_activity_contexts_group_kind_check
  CHECK (group_kind IN ('single','bulk','cascade','undo'));
