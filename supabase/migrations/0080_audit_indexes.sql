-- The audit of 2026-11-11 asked the catalog which foreign keys no index starts with. Without one, every
-- lookup from the parent side and every delete or key change of a parent row reads the whole child table.
-- 0074 covered the hottest; these are the rest that a screen or a cascade really uses. Columns that are
-- mostly null get a partial index, so the index stays as small as the rows that use it.

-- Chat: taking a message back sets `reply_to_id` to null on the messages that answered it.
create index if not exists messages_by_reply on public.messages(reply_to_id) where reply_to_id is not null;
-- "Chỉ mình tôi tắt tiếng": one person's settings across their conversations, and their removal with the account.
create index if not exists conversation_settings_by_user on public.conversation_settings(user_id);
-- Rooms a person opened.
create index if not exists conversations_by_owner on public.conversations(owner_id) where owner_id is not null;

-- Calendar: "who lets me see when they are busy" and what a group was given, asked on every shared view.
create index if not exists availability_shares_by_user on public.availability_shares(user_id) where user_id is not null;
create index if not exists availability_shares_by_group on public.availability_shares(group_id) where group_id is not null;
create index if not exists event_shares_by_group on public.event_shares(group_id) where group_id is not null;
create index if not exists calendar_events_by_group on public.calendar_events(group_id) where group_id is not null;

-- Meetups: a meetup's page reads its comments and its proposed times; a group's page reads its meetups.
create index if not exists meetup_comments_by_meetup on public.meetup_comments(meetup_id, created_at);
create index if not exists meetup_time_options_by_meetup on public.meetup_time_options(meetup_id);
create index if not exists meetups_by_group on public.meetups(group_id) where group_id is not null;

-- Invitation links are listed by who or what they are for.
create index if not exists friend_invites_by_owner on public.friend_invites(owner_id);
create index if not exists group_invites_by_group on public.group_invites(group_id);
-- "Góp ý của tôi".
create index if not exists admin_feedback_by_sender on public.admin_feedback(sender_id, created_at desc);

-- The same index twice: the primary key (owner_id, post_day) is read backwards for "newest first" as well,
-- so the second one only made every posted photo write two entries.
drop index if exists public.moment_post_days_recent;
