-- The Home feed is the app's first screen now, at "/". The Mode screen moved to "/mode", so the alert
-- "… vừa bật mode" has to lead there. An installed app that still runs an older build does not know
-- "/mode" and falls back to its own first screen, which is Mode there.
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
    'mode:' || who::text || ':' || p.user_id::text, interval '1 minute')
  from public.friend_pins p
  join public.notification_preferences pref on pref.user_id = p.user_id
  where p.friend_id = who and coalesce((pref.category_push->>'friend_mode')::boolean, false)
    and private.can_contact(who, p.user_id);
  return null;
end $$;

-- The alerts already in people's inboxes follow.
update public.notifications set action_path = '/mode' where category = 'friend_mode' and action_path = '/';
