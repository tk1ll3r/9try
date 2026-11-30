-- Habits and notes left the app (2026-11-11). As with the map in 0071, nothing can be read or written
-- through the API any more, while the rows themselves stay: a person's data export still holds them, an
-- installed app that runs an older build gets a refusal instead of a broken screen, and the removal can
-- be undone with one grant. Dropping the tables for good is a separate, deliberate step (docs/deployment.md).

-- 1. Notes. No function answers and the tables take no direct read or write.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('list_notes_for_me', 'list_note_shares', 'share_note', 'revoke_note_share', 'can_read_shared_note', 'can_edit_shared_note',
                        'complete_routine', 'undo_routine_completion')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
revoke all on public.personal_notes, public.note_shares from anon, authenticated;

-- Nobody listens for "notes" any more, so a change to a note tells nobody.
drop trigger if exists personal_notes_realtime on public.personal_notes;
drop function if exists private.emit_note_change();

-- 2. Habits. A habit is a row of personal_tasks that repeats, and each time it was done a row of
-- routine_completions. The completions take no read or write; the task table stays in use for one-off
-- tasks, so the rule goes on the rows: none may become, or be added as, a repeating one. NOT VALID leaves
-- the habits that exist where they are.
revoke all on public.routine_completions from anon, authenticated;
alter table public.personal_tasks drop constraint if exists personal_tasks_no_new_habits;
alter table public.personal_tasks add constraint personal_tasks_no_new_habits check (recurrence = 'none') not valid;
