-- Pushes on time, for everything that is not a chat message.
--
-- A push goes out when the database calls the worker (0035). Three kinds of push waited for a call that
-- came late (measured 2026-11-28 on the local stack):
--  1. A reminder at a time ("Sắp diễn ra" 30 minutes before an event or a meetup, a personal reminder)
--     reached the inbox only through the job of every minute: up to 60 s late.
--  2. A push put off on purpose (a changed event, a pinned friend's mode: one push for a burst of changes,
--     0035) and a push tried again after a refusal (2, 4, 8, 16 minutes) were due with nobody to call the
--     worker, and waited for the job of every five minutes (0058).
--  3. Telling again about the same thing (a second comment on a post, new photos, a shared expense book…)
--     brings the notification up to date, which does not pass the trigger that calls the worker: up to
--     five minutes too. Chat calls the worker itself (0107, 0117).
--
-- Now `notify` calls the worker for a push that is due at once, and a job on every minute and every five
-- seconds puts due reminders into the inbox and calls the worker when anything is due. When nothing is, it
-- does not call it: what the worker is called for costs more than this one look at an index (idx_reminders_due).

-- 3. As 0035, and the worker is called when the push is due now.
create or replace function private.notify(p_user_id uuid, p_category text, p_title text, p_body text, p_action_path text, p_key text, p_delay interval default interval '0')
returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications(user_id, category, title, body, action_path, dedupe_key)
  values (p_user_id, p_category, p_title, p_body, p_action_path, p_key)
  on conflict (dedupe_key) do update
    set title = excluded.title, body = excluded.body, action_path = excluded.action_path, read_at = null, created_at = now();
  insert into public.reminders(user_id, category, due_at, payload, idempotency_key)
  values (p_user_id, p_category, now() + p_delay, jsonb_build_object('title', p_title, 'body', p_body, 'action_path', p_action_path), p_key)
  on conflict (idempotency_key) do update
    set status = 'pending', attempts = 0, due_at = excluded.due_at, delivered_at = null, payload = excluded.payload, last_error = null;
  perform private.emit(p_user_id, 'notifications');
  -- A new notification has just called it through its trigger; once per transaction is all it does.
  if p_delay <= interval '0' then perform private.kick_push_worker(); end if;
end $$;

-- 2. A burst of changes is one push, told 15 s after the last change instead of a minute (0035, 0081): a
-- friend turning a mode on and a changed event reach people that much sooner, and a few quick edits are
-- still one alert.
create or replace function private.after_activity_mode_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who uuid := coalesce(new.user_id, old.user_id); custom_label text;
begin
  if tg_op = 'DELETE' then
    delete from public.notifications n using public.reminders r
    where n.dedupe_key = r.idempotency_key and r.idempotency_key like 'mode:' || who::text || ':%' and r.status = 'pending';
    update public.reminders r set status = 'canceled' where r.idempotency_key like 'mode:' || who::text || ':%' and r.status = 'pending';
    return null;
  end if;
  if tg_op = 'UPDATE' and old.mode = new.mode and old.expires_at > now() then return null; end if;
  select c.label into custom_label from public.custom_activity_modes c where c.user_id = who and c.mode = new.mode;
  perform private.notify(p.user_id, 'friend_mode', private.display_name_of(who) || ' vừa bật mode', coalesce(custom_label, 'mode:' || new.mode), '/mode',
    'mode:' || who::text || ':' || p.user_id::text, interval '15 seconds')
  from public.friend_pins p
  join public.notification_preferences pref on pref.user_id = p.user_id
  where p.friend_id = who and coalesce((pref.category_push->>'friend_mode')::boolean, false)
    and private.can_contact(who, p.user_id);
  return null;
end $$;

create or replace function private.after_calendar_event_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then perform private.forget_reminders(old.id); return null; end if;
  perform private.remind_event(new.id);
  -- A new name or time is told to the friends who see the event, once for a burst of changes.
  if tg_op = 'UPDATE' and new.visibility = 'selected_friends'
     and (new.title, new.start_at, new.end_at, new.all_day_start, new.all_day_end_exclusive)
       is distinct from (old.title, old.start_at, old.end_at, old.all_day_start, old.all_day_end_exclusive) then
    perform private.notify(s.user_id, 'event_changed', private.display_name_of(new.owner_id) || ' đã đổi một sự kiện', new.title,
      '/calendar/shared/' || new.owner_id::text, 'evchange:' || new.id::text || ':' || s.user_id::text, interval '15 seconds')
    from public.event_shares s
    where s.event_id = new.id and s.user_id is not null and private.can_contact(new.owner_id, s.user_id);
  end if;
  return null;
end $$;

-- 1 and 2. What is due goes out: reminders into the inbox (their trigger calls the worker), and the worker
-- is called for any push that came due in the meantime.
create function private.push_due() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.deliver_due_reminders();
  if exists(select 1 from public.reminders r where r.status = 'pending' and r.due_at <= now() and r.attempts < 5) then
    perform private.kick_push_worker();
  end if;
end $$;

revoke all on function private.push_due() from public;

do $$
begin
  -- On the minute, as before: pg_cron starts it at second 0 (00.01 s measured), and an event starts on a minute, so
  -- its "Sắp diễn ra" goes out within a second of being due. schedule() replaces the job of the same name.
  perform cron.schedule('deliver-due-reminders', '* * * * *', 'select private.push_due()');
  begin
    -- And every five seconds for the rest: a push put off or tried again, a personal reminder set to another second.
    -- pg_cron 1.5 and later run a job every few seconds.
    perform cron.schedule('push-due', '5 seconds', 'select private.push_due()');
  exception when others then
    raise warning 'pg_cron runs nothing more often than every minute here (%). What is due then goes out on the minute.', sqlerrm;
  end;
  -- pg_cron writes a line for every run; at thirteen runs a minute, only the last two days are kept.
  perform cron.schedule('purge-cron-history', '41 3 * * *', $q$delete from cron.job_run_details where end_time < now() - interval '2 days'$q$);
exception when others then
  raise warning 'pg_cron is unavailable (%). Reminders and put-off pushes then go out only when something else calls the worker.', sqlerrm;
end $$;
