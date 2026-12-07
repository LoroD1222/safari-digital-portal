-- Safari Digital portal: cold calling video follow-up.
-- "Video sent" can take the day and time agreed on the call (default: next working day 09:00 EAT),
-- and Settings keeps an editable follow-up script and WhatsApp message for the video.
-- Run once in Supabase → SQL Editor, after 0044_call_video_sent.sql.

alter table public.call_settings add column if not exists video_script text check (video_script is null or length(video_script) <= 6000);
alter table public.call_settings add column if not exists video_whatsapp text check (video_whatsapp is null or length(video_whatsapp) <= 2000);

-- Log a call and move the number on:
--   no answer → tomorrow 09:00 EAT (after the 3rd try: unreachable) · call back → at the time given
--   video sent → call again the next working day 09:00 EAT
--   interested / not interested / wrong number → out of the queue (not interested can also go on Do not call)
create or replace function public.log_call(p_contact_id uuid, p_outcome text, p_note text default null, p_callback_at timestamptz default null, p_dnc boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  c public.call_contacts%rowtype;
  tries integer;
  next_status text;
  next_at timestamptz;
begin
  select * into c from public.call_contacts where id = p_contact_id for update;
  if not found or not public.can_call(c.client_id) then raise exception 'Not allowed'; end if;
  if c.claimed_by is not null and c.claimed_by <> auth.uid() and c.claimed_at > now() - interval '15 minutes' then
    raise exception 'Someone else is calling this number right now';
  end if;
  if p_outcome not in ('no_answer', 'callback', 'video_sent', 'interested', 'not_interested', 'wrong_number') then raise exception 'Unknown outcome'; end if;
  if p_outcome = 'video_sent' and p_callback_at is not null and p_callback_at <= now() then raise exception 'Pick a time in the future for the follow-up call'; end if;
  if p_outcome = 'callback' and (p_callback_at is null or p_callback_at <= now()) then raise exception 'Pick a time in the future for the call back'; end if;
  tries := c.attempts + 1;
  next_status := case p_outcome
    when 'no_answer' then case when tries >= 3 then 'unreachable' else 'retry' end
    when 'callback' then 'callback'
    when 'video_sent' then 'callback'
    when 'not_interested' then case when p_dnc then 'dnc' else 'not_interested' end
    else p_outcome end;
  next_at := case
    when next_status = 'retry' then ((((now() at time zone 'UTC') + interval '3 hours')::date + 1) + time '06:00') at time zone 'UTC'
    when p_outcome = 'video_sent' and p_callback_at is not null then p_callback_at
    when p_outcome = 'video_sent' then
      -- next working day (Mon–Fri), 09:00 EAT = 06:00 UTC
      ((((now() at time zone 'UTC') + interval '3 hours')::date
        + case extract(isodow from ((now() at time zone 'UTC') + interval '3 hours')::date)::int when 5 then 3 when 6 then 2 else 1 end) + time '06:00') at time zone 'UTC'
    when next_status = 'callback' then p_callback_at
    else null end;
  insert into public.call_logs (client_id, contact_id, list_id, outcome, note)
  values (c.client_id, c.id, c.list_id, p_outcome, nullif(trim(coalesce(p_note, '')), ''));
  update public.call_contacts
     set attempts = tries, status = next_status, next_call_at = next_at, last_called_at = now(), last_outcome = p_outcome,
         claimed_by = null, claimed_at = null
   where id = c.id;
  if p_outcome = 'not_interested' and p_dnc then
    insert into public.call_dnc (client_id, phone, reason) values (c.client_id, c.phone, 'Not interested') on conflict do nothing;
  end if;
  return next_status;
end;
$$;
revoke execute on function public.log_call(uuid, text, text, timestamptz, boolean) from public, anon;
grant execute on function public.log_call(uuid, text, text, timestamptz, boolean) to authenticated;
