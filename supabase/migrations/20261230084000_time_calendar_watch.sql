CREATE TABLE public.time_calendar_channels (
  channel_id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.time_calendar_accounts(id) ON DELETE CASCADE,
  calendar_id uuid,
  resource_id text NOT NULL CHECK (char_length(resource_id) BETWEEN 1 AND 1024),
  registered_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at) AND expires_at > registered_at),
  retired_at timestamptz,
  last_message_number numeric(20,0) NOT NULL DEFAULT 0 CHECK (last_message_number >= 0),
  last_notification_at timestamptz,
  FOREIGN KEY (account_id,calendar_id) REFERENCES public.time_calendar_calendars(account_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX time_calendar_channels_current ON public.time_calendar_channels(account_id,calendar_id)
  NULLS NOT DISTINCT WHERE retired_at IS NULL;
CREATE INDEX time_calendar_channels_by_account ON public.time_calendar_channels(account_id,expires_at);
ALTER TABLE public.time_calendar_channels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_calendar_channels FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_channels(p_worker_id uuid,p_account_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.time_calendar_worker_account(p_worker_id,p_account_id);
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('channel_id',channel_id,'calendar_id',calendar_id,
    'resource_id',resource_id,'registered_at',registered_at,'expires_at',expires_at)),'[]')
    FROM public.time_calendar_channels WHERE account_id = p_account_id AND retired_at IS NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_worker_set_channel(
  p_worker_id uuid,p_account_id uuid,p_calendar_id uuid,p_channel_id uuid,p_resource_id text,p_expires_at timestamptz
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_now timestamptz := clock_timestamp();
BEGIN
  PERFORM public.time_calendar_worker_account(p_worker_id,p_account_id);
  IF p_channel_id IS NULL OR p_resource_id IS NULL OR char_length(p_resource_id) NOT BETWEEN 1 AND 1024
    OR p_expires_at IS NULL OR p_expires_at <= v_now OR p_expires_at > v_now + interval '30 days'
    OR (p_calendar_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_calendar_calendars
      WHERE account_id = p_account_id AND id = p_calendar_id AND read_enabled AND state = 'active')) THEN
    RAISE invalid_parameter_value USING MESSAGE = 'Invalid calendar channel';
  END IF;
  DELETE FROM public.time_calendar_channels WHERE account_id = p_account_id AND expires_at <= v_now;
  UPDATE public.time_calendar_channels SET retired_at = v_now
    WHERE account_id = p_account_id AND calendar_id IS NOT DISTINCT FROM p_calendar_id AND retired_at IS NULL;
  INSERT INTO public.time_calendar_channels(channel_id,account_id,calendar_id,resource_id,registered_at,expires_at)
  VALUES (p_channel_id,p_account_id,p_calendar_id,p_resource_id,v_now,p_expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.time_calendar_accept_webhook(
  p_channel_id uuid,p_resource_id text,p_message_number text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_account uuid;
  v_channel public.time_calendar_channels;
  v_number numeric(20,0);
BEGIN
  IF p_message_number IS NULL OR p_message_number !~ '^[0-9]{1,20}$' THEN RETURN false; END IF;
  v_number := p_message_number::numeric;
  SELECT account_id INTO v_account FROM public.time_calendar_channels WHERE channel_id = p_channel_id;
  IF v_account IS NULL THEN RETURN false; END IF;
  -- Keep the lock order shared with channel registration and account lifecycle.
  PERFORM 1 FROM public.time_calendar_accounts WHERE id = v_account
    AND status IN ('active','delayed','error','insufficient_scope') FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO v_channel FROM public.time_calendar_channels WHERE channel_id = p_channel_id
    AND resource_id = p_resource_id AND expires_at > v_now
    AND (retired_at IS NULL OR retired_at + interval '5 minutes' > v_now) FOR UPDATE;
  IF NOT FOUND OR v_number <= v_channel.last_message_number THEN RETURN false; END IF;
  IF v_channel.calendar_id IS NOT NULL AND NOT EXISTS (SELECT FROM public.time_calendar_calendars
      WHERE id = v_channel.calendar_id AND state = 'active' AND read_enabled) THEN
    RETURN false;
  END IF;
  UPDATE public.time_calendar_channels SET last_message_number = v_number
    WHERE channel_id = p_channel_id;
  IF v_channel.last_notification_at > v_now - interval '10 seconds' THEN RETURN false; END IF;
  UPDATE public.time_calendar_channels SET last_notification_at = v_now WHERE channel_id = p_channel_id;
  UPDATE public.time_calendar_accounts SET next_attempt_at = least(next_attempt_at,v_now),
    last_calendar_list_at = CASE WHEN v_channel.calendar_id IS NULL THEN NULL ELSE last_calendar_list_at END
    WHERE id = v_account;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.time_calendar_worker_channels(uuid,uuid),
  public.time_calendar_worker_set_channel(uuid,uuid,uuid,uuid,text,timestamptz),
  public.time_calendar_accept_webhook(uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.time_calendar_worker_channels(uuid,uuid),
  public.time_calendar_worker_set_channel(uuid,uuid,uuid,uuid,text,timestamptz),
  public.time_calendar_accept_webhook(uuid,text,text) TO service_role;
