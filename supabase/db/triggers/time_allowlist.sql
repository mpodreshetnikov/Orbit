CREATE OR REPLACE TRIGGER time_allowlist_changed AFTER DELETE OR UPDATE OF auth_user_id, email
  ON public.allowed_users FOR EACH ROW EXECUTE FUNCTION public.time_allowlist_changed();

CREATE OR REPLACE TRIGGER time_account_unlinked AFTER UPDATE OF auth_user_id
  ON public.time_members FOR EACH ROW
  WHEN (OLD.auth_user_id IS NOT NULL AND NEW.auth_user_id IS NULL AND NEW.status = 'active')
  EXECUTE FUNCTION public.time_account_unlinked();
