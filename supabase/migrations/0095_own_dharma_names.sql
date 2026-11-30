-- A Dharma name of one's own (owner, 2026-11-19): "Thích" and then one to three words the person types,
-- instead of only the app's suggestions (which stay, as ideas). The rules, the same in the app
-- (src/modules/meditation/domain/Meditation.ts, `dharmaNameProblem`):
--   - "Thích " then 1–3 words of 1–10 Vietnamese letters each, one space between, 40 characters at most;
--   - no word from a list of rude ones, and not the name of a well-known monk or of the Buddha ("Ca", "Ca Mâu Ni");
--   - nobody else has it, whatever its capitals.
-- The letters are listed rather than matched with [[:alpha:]], which depends on the database's locale.
-- The app writes each word with a capital; the database keeps what it is sent.

create function private.dharma_letters() returns text
language sql immutable set search_path = '' as $$ select 'aàáạảãâầấậẩẫăằắặẳẵbcdđeèéẹẻẽêềếệểễfghiìíịỉĩjklmnoòóọỏõôồốộổỗơờớợởỡpqrstuùúụủũưừứựửữvwxyỳýỵỷỹzAÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴBCDĐEÈÉẸẺẼÊỀẾỆỂỄFGHIÌÍỊỈĨJKLMNOÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠPQRSTUÙÚỤỦŨƯỪỨỰỬỮVWXYỲÝỴỶỸZ'::text $$;

create function private.dharma_rude() returns text[]
language sql immutable set search_path = '' as $$ select array['đụ', 'địt', 'đéo', 'lồn', 'cặc', 'buồi', 'đĩ', 'điếm', 'cứt', 'đái', 'ỉa', 'dâm', 'đít', 'chó', 'lợn', 'ngu', 'đần', 'khốn', 'nạn', 'fuck', 'shit', 'sex', 'porn', 'dick', 'vãi', 'đm', 'dm', 'vcl', 'vl', 'clm', 'cc', 'dcm', 'cmm', 'loz', 'lol'] $$;

-- Why a name cannot be taken, or null: 'invalid dharma name' (its shape) or 'dharma name not allowed' (its words).
create function private.dharma_name_problem(p_name text) returns text
language plpgsql immutable set search_path = '' as $$
declare rest text; word text;
begin
  if p_name is null or char_length(p_name) > 40 then return 'invalid dharma name'; end if;
  rest := substring(p_name from '^Thích (.+)$');
  if rest is null or rest !~ ('^[' || private.dharma_letters() || ']{1,10}( [' || private.dharma_letters() || ']{1,10}){0,2}$') then
    return 'invalid dharma name';
  end if;
  foreach word in array string_to_array(lower(rest), ' ') loop
    if word = any(private.dharma_rude()) then return 'dharma name not allowed'; end if;
  end loop;
  if lower(rest) = any(select lower(x) from unnest(private.dharma_blocked() || array['Ca', 'Ca Mâu Ni', 'Ca Mầu Ni']) x) then
    return 'dharma name not allowed';
  end if;
  return null;
end $$;

create or replace function public.take_dharma_name(p_name text) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); cleaned text := normalize(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), NFC); problem text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
  if private.meditation_level(private.meditation_total(me)) < private.dharma_name_level() then raise exception 'not eligible'; end if;
  problem := private.dharma_name_problem(cleaned);
  if problem is not null then raise exception '%', problem; end if;
  if exists (select 1 from public.meditation_dharma_names n where lower(n.name) = lower(cleaned)) then raise exception 'name taken'; end if;
  begin
    insert into public.meditation_dharma_names(user_id, name) values (me, cleaned);
  exception when unique_violation then
    if exists (select 1 from public.meditation_dharma_names n where n.user_id = me) then raise exception 'already named'; end if;
    raise exception 'name taken';
  end;
  perform private.emit_meditation(me, null);
  return cleaned;
end $$;

-- Two names that differ only in capitals are one name.
create unique index meditation_dharma_names_lower on public.meditation_dharma_names (lower(name));

revoke all on function private.dharma_letters(), private.dharma_rude(), private.dharma_name_problem(text) from public, anon, authenticated;
