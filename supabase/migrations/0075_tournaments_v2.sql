-- Hội thao 2.0 (plan 4). The brackets move from the app's code into the database, so the admin can edit
-- contents and athletes; every match is opened, started, scored live and finished by the admin; a bet is
-- final; members see a coin leaderboard and can send each other coins or ask for some; the admin manages
-- every wallet. Coins stay free play: nothing is bought or cashed out.

-- 1. A match id is a content id and a number. Contents are rows now, so the check is the shape only;
-- functions check that the match exists.
create or replace function private.valid_tournament_match_id(p_match_id text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_match_id ~ '^[a-z][a-z0-9-]{1,24}-[0-9]{1,3}$', false)
$$;

create table public.tournament_categories (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{1,20}$'),
  name text not null check (length(trim(name)) between 1 and 60),
  sport text not null default '' check (length(sport) <= 40),
  format_note text not null default '' check (length(format_note) <= 80),
  status text not null default 'coming_soon' check (status in ('coming_soon', 'scheduled', 'live', 'finished', 'hidden')),
  play_date date,
  sort_order integer not null default 0,
  pools jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- A side is what the app already used: {"kind":"player","name"}, {"kind":"winner"|"loser","match"}, {"kind":"pool","pool","place"}.
create table public.tournament_matches (
  match_id text primary key check (private.valid_tournament_match_id(match_id)),
  category_id text not null references public.tournament_categories(id) on delete cascade,
  number integer not null check (number between 1 and 999),
  round text not null check (length(round) between 1 and 40),
  round_order integer not null default 0,
  pool text,
  side_a jsonb not null,
  side_b jsonb not null,
  scheduled_at timestamptz,
  court text check (court is null or length(court) <= 20),
  state text not null default 'scheduled' check (state in ('scheduled', 'live', 'finished')),
  live_score text not null default '' check (length(live_score) <= 40),
  updated_at timestamptz not null default now(),
  unique (category_id, number),
  check (match_id = category_id || '-' || number)
);
create index tournament_matches_by_category on public.tournament_matches(category_id, round_order, number);
alter table public.tournament_categories enable row level security;
alter table public.tournament_matches enable row level security;
revoke all on public.tournament_categories, public.tournament_matches from public, anon, authenticated;

-- Tomorrow (2026-11-08) only Đơn nam, Đơn nữ and Đôi nam nữ are played; the rest is coming soon.
insert into public.tournament_categories(id, name, sport, format_note, status, play_date, sort_order, pools) values
  ('bd-ms', 'Đơn nam', 'Cầu lông', '28 trận · Loại trực tiếp', 'scheduled', date '2026-11-08', 0, '[]'::jsonb),
  ('bd-ws', 'Đơn nữ', 'Cầu lông', '21 trận · Loại trực tiếp', 'scheduled', date '2026-11-08', 1, '[]'::jsonb),
  ('bd-md', 'Đôi nam', 'Cầu lông', '18 trận · Có tranh hạng ba', 'coming_soon', null, 3, '[]'::jsonb),
  ('bd-wd', 'Đôi nữ', 'Cầu lông', '15 trận · Loại trực tiếp', 'coming_soon', null, 4, '[]'::jsonb),
  ('bd-xd', 'Đôi nam nữ', 'Cầu lông', '13 trận · Loại trực tiếp', 'scheduled', date '2026-11-08', 2, '[]'::jsonb),
  ('tt-men', 'Nam', 'Bóng bàn', '25 trận · Vòng bảng + loại trực tiếp', 'coming_soon', null, 5, '[{"id":"A","entrants":["Nguyễn Văn Thương","Brendan","Lê Công Phúc"]},{"id":"B","entrants":["Huỳnh Phúc Quang Tú","Nguyễn Quốc Kiệt","Trần Trung Toàn"]},{"id":"C","entrants":["Dương Trần Anh Tú","Nguyễn Bá Việt Tuấn","Đỗ Văn Đức Đạt","Nguyễn Phúc Hậu"]},{"id":"D","entrants":["Nguyễn Nam Trung","Nguyễn Quốc Nguyên","Nguyễn Mạnh Toàn","Nguyễn Võ Song Toàn"]}]'::jsonb),
  ('tt-women', 'Nữ', 'Bóng bàn', '14 trận · Vòng bảng + loại trực tiếp', 'coming_soon', null, 6, '[{"id":"A","entrants":["Nguyễn Ngọc Thanh Tuyền","Lê Thị Như Quỳnh","Dương Thị Tú Yến"]},{"id":"B","entrants":["Lê Thị Triều Mến","Huỳnh Thanh Tuyền","Dương Khả Vân"]},{"id":"C","entrants":["Trần Thị Kim Hồng","Nguyễn Bá Minh Vy","Châu Huệ Mẫn"]}]'::jsonb);

insert into public.tournament_matches(match_id, category_id, number, round, round_order, pool, side_a, side_b) values
  ('bd-ms-1', 'bd-ms', 1, 'Vòng 1', 0, null, '{"kind":"player","name":"Trương Bảo Duy"}'::jsonb, '{"kind":"player","name":"Nguyễn Quốc Nguyên"}'::jsonb),
  ('bd-ms-2', 'bd-ms', 2, 'Vòng 1', 0, null, '{"kind":"player","name":"Phan Phước Toàn"}'::jsonb, '{"kind":"player","name":"Nguyễn Nam Trung"}'::jsonb),
  ('bd-ms-3', 'bd-ms', 3, 'Vòng 1', 0, null, '{"kind":"player","name":"Đỗ Văn Đức Đạt"}'::jsonb, '{"kind":"player","name":"Nguyễn Hữu Thọ"}'::jsonb),
  ('bd-ms-4', 'bd-ms', 4, 'Vòng 1', 0, null, '{"kind":"player","name":"Nguyễn Hữu Đạt"}'::jsonb, '{"kind":"player","name":"Nguyễn Hữu Nghĩa"}'::jsonb),
  ('bd-ms-5', 'bd-ms', 5, 'Vòng 1', 0, null, '{"kind":"player","name":"Lê Văn Ni"}'::jsonb, '{"kind":"player","name":"Nguyễn Võ Song Toàn"}'::jsonb),
  ('bd-ms-6', 'bd-ms', 6, 'Vòng 1', 0, null, '{"kind":"player","name":"Nguyễn Hồng Đức"}'::jsonb, '{"kind":"player","name":"Nguyễn Thái Sơn"}'::jsonb),
  ('bd-ms-7', 'bd-ms', 7, 'Vòng 1', 0, null, '{"kind":"player","name":"Phan Hữu Nhân"}'::jsonb, '{"kind":"player","name":"Dương Văn Súa"}'::jsonb),
  ('bd-ms-8', 'bd-ms', 8, 'Vòng 1', 0, null, '{"kind":"player","name":"Bùi Trung Kiên"}'::jsonb, '{"kind":"player","name":"Lê Quang Huy"}'::jsonb),
  ('bd-ms-9', 'bd-ms', 9, 'Vòng 1', 0, null, '{"kind":"player","name":"Lê Văn Huy"}'::jsonb, '{"kind":"player","name":"Nguyễn Quang Thụy"}'::jsonb),
  ('bd-ms-10', 'bd-ms', 10, 'Vòng 1', 0, null, '{"kind":"player","name":"Bùi Thiên Triệu"}'::jsonb, '{"kind":"player","name":"Lê Thanh Sang"}'::jsonb),
  ('bd-ms-11', 'bd-ms', 11, 'Vòng 1', 0, null, '{"kind":"player","name":"Đoàn Trí Khoa"}'::jsonb, '{"kind":"player","name":"Nguyễn Trung Minh Phát"}'::jsonb),
  ('bd-ms-12', 'bd-ms', 12, 'Vòng 1', 0, null, '{"kind":"player","name":"Phan Gia Khánh"}'::jsonb, '{"kind":"player","name":"Nguyễn Hữu Thời"}'::jsonb),
  ('bd-ms-13', 'bd-ms', 13, 'Vòng 1', 0, null, '{"kind":"player","name":"Nguyễn Văn Thương"}'::jsonb, '{"kind":"player","name":"Hồ Quang Chí Mỹ"}'::jsonb),
  ('bd-ms-14', 'bd-ms', 14, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Nguyễn Thanh Liêm"}'::jsonb, '{"kind":"winner","match":1}'::jsonb),
  ('bd-ms-15', 'bd-ms', 15, 'Vòng 1/8', 1, null, '{"kind":"winner","match":2}'::jsonb, '{"kind":"winner","match":3}'::jsonb),
  ('bd-ms-16', 'bd-ms', 16, 'Vòng 1/8', 1, null, '{"kind":"winner","match":4}'::jsonb, '{"kind":"winner","match":5}'::jsonb),
  ('bd-ms-17', 'bd-ms', 17, 'Vòng 1/8', 1, null, '{"kind":"winner","match":6}'::jsonb, '{"kind":"winner","match":7}'::jsonb),
  ('bd-ms-18', 'bd-ms', 18, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Nguyễn Như Thuật"}'::jsonb, '{"kind":"winner","match":8}'::jsonb),
  ('bd-ms-19', 'bd-ms', 19, 'Vòng 1/8', 1, null, '{"kind":"winner","match":9}'::jsonb, '{"kind":"winner","match":10}'::jsonb),
  ('bd-ms-20', 'bd-ms', 20, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Trương Lê Bình Thuận"}'::jsonb, '{"kind":"winner","match":11}'::jsonb),
  ('bd-ms-21', 'bd-ms', 21, 'Vòng 1/8', 1, null, '{"kind":"winner","match":12}'::jsonb, '{"kind":"winner","match":13}'::jsonb),
  ('bd-ms-22', 'bd-ms', 22, 'Tứ kết', 2, null, '{"kind":"winner","match":14}'::jsonb, '{"kind":"winner","match":15}'::jsonb),
  ('bd-ms-23', 'bd-ms', 23, 'Tứ kết', 2, null, '{"kind":"winner","match":16}'::jsonb, '{"kind":"winner","match":17}'::jsonb),
  ('bd-ms-24', 'bd-ms', 24, 'Tứ kết', 2, null, '{"kind":"winner","match":18}'::jsonb, '{"kind":"winner","match":19}'::jsonb),
  ('bd-ms-25', 'bd-ms', 25, 'Tứ kết', 2, null, '{"kind":"winner","match":20}'::jsonb, '{"kind":"winner","match":21}'::jsonb),
  ('bd-ms-26', 'bd-ms', 26, 'Bán kết', 3, null, '{"kind":"winner","match":22}'::jsonb, '{"kind":"winner","match":23}'::jsonb),
  ('bd-ms-27', 'bd-ms', 27, 'Bán kết', 3, null, '{"kind":"winner","match":24}'::jsonb, '{"kind":"winner","match":25}'::jsonb),
  ('bd-ms-28', 'bd-ms', 28, 'Chung kết', 4, null, '{"kind":"winner","match":26}'::jsonb, '{"kind":"winner","match":27}'::jsonb),
  ('bd-ws-1', 'bd-ws', 1, 'Vòng 1', 0, null, '{"kind":"player","name":"Lê Huỳnh Ngọc Phượng"}'::jsonb, '{"kind":"player","name":"Chạch Tường Vy"}'::jsonb),
  ('bd-ws-2', 'bd-ws', 2, 'Vòng 1', 0, null, '{"kind":"player","name":"Nguyễn Phạm Yến Như"}'::jsonb, '{"kind":"player","name":"Đinh Thị Khánh Linh"}'::jsonb),
  ('bd-ws-3', 'bd-ws', 3, 'Vòng 1', 0, null, '{"kind":"player","name":"Phạm Thạch An Khánh"}'::jsonb, '{"kind":"player","name":"Nguyễn Thị Nhật Anh"}'::jsonb),
  ('bd-ws-4', 'bd-ws', 4, 'Vòng 1', 0, null, '{"kind":"player","name":"Trương Như Ý"}'::jsonb, '{"kind":"player","name":"Trần Thị Ngọc Trâm"}'::jsonb),
  ('bd-ws-5', 'bd-ws', 5, 'Vòng 1', 0, null, '{"kind":"player","name":"Vũ Thị Hiếu"}'::jsonb, '{"kind":"player","name":"Huỳnh Thị Thảo Vy"}'::jsonb),
  ('bd-ws-6', 'bd-ws', 6, 'Vòng 1', 0, null, '{"kind":"player","name":"Châu Huệ Mẫn"}'::jsonb, '{"kind":"player","name":"Nguyễn Thảo Vy"}'::jsonb),
  ('bd-ws-7', 'bd-ws', 7, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Võ Trúc Quỳnh"}'::jsonb, '{"kind":"winner","match":1}'::jsonb),
  ('bd-ws-8', 'bd-ws', 8, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Trịnh Thị Thu Sương"}'::jsonb, '{"kind":"player","name":"Trương Hồ Bảo Ngọc"}'::jsonb),
  ('bd-ws-9', 'bd-ws', 9, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Phạm Thị Thanh"}'::jsonb, '{"kind":"winner","match":2}'::jsonb),
  ('bd-ws-10', 'bd-ws', 10, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Bùi Thị Thủy Tiên"}'::jsonb, '{"kind":"winner","match":3}'::jsonb),
  ('bd-ws-11', 'bd-ws', 11, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Phạm Lê Ngọc Mỹ"}'::jsonb, '{"kind":"winner","match":4}'::jsonb),
  ('bd-ws-12', 'bd-ws', 12, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Nguyễn Ngọc Thanh Tuyền"}'::jsonb, '{"kind":"player","name":"Võ Thị Thanh Nhàn"}'::jsonb),
  ('bd-ws-13', 'bd-ws', 13, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Nguyễn Bá Minh Vy"}'::jsonb, '{"kind":"winner","match":5}'::jsonb),
  ('bd-ws-14', 'bd-ws', 14, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Nguyễn Kiều Nhung"}'::jsonb, '{"kind":"winner","match":6}'::jsonb),
  ('bd-ws-15', 'bd-ws', 15, 'Tứ kết', 2, null, '{"kind":"winner","match":7}'::jsonb, '{"kind":"winner","match":8}'::jsonb),
  ('bd-ws-16', 'bd-ws', 16, 'Tứ kết', 2, null, '{"kind":"winner","match":9}'::jsonb, '{"kind":"winner","match":10}'::jsonb),
  ('bd-ws-17', 'bd-ws', 17, 'Tứ kết', 2, null, '{"kind":"winner","match":11}'::jsonb, '{"kind":"winner","match":12}'::jsonb),
  ('bd-ws-18', 'bd-ws', 18, 'Tứ kết', 2, null, '{"kind":"winner","match":13}'::jsonb, '{"kind":"winner","match":14}'::jsonb),
  ('bd-ws-19', 'bd-ws', 19, 'Bán kết', 3, null, '{"kind":"winner","match":15}'::jsonb, '{"kind":"winner","match":16}'::jsonb),
  ('bd-ws-20', 'bd-ws', 20, 'Bán kết', 3, null, '{"kind":"winner","match":17}'::jsonb, '{"kind":"winner","match":18}'::jsonb),
  ('bd-ws-21', 'bd-ws', 21, 'Chung kết', 4, null, '{"kind":"winner","match":19}'::jsonb, '{"kind":"winner","match":20}'::jsonb),
  ('bd-md-1', 'bd-md', 1, 'Vòng 1', 0, null, '{"kind":"player","name":"P301"}'::jsonb, '{"kind":"player","name":"Pé dâu và anh Hạt dẻ"}'::jsonb),
  ('bd-md-2', 'bd-md', 2, 'Vòng 1', 0, null, '{"kind":"player","name":"K68"}'::jsonb, '{"kind":"player","name":"Búp măng non"}'::jsonb),
  ('bd-md-3', 'bd-md', 3, 'Vòng 1/8', 1, null, '{"kind":"player","name":"315QT"}'::jsonb, '{"kind":"winner","match":1}'::jsonb),
  ('bd-md-4', 'bd-md', 4, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Trần Tuấn Khanh - Huỳnh Hữu Nghĩa"}'::jsonb, '{"kind":"player","name":"Dưỡng sinh"}'::jsonb),
  ('bd-md-5', 'bd-md', 5, 'Vòng 1/8', 1, null, '{"kind":"player","name":"T&T"}'::jsonb, '{"kind":"player","name":"P315"}'::jsonb),
  ('bd-md-6', 'bd-md', 6, 'Vòng 1/8', 1, null, '{"kind":"player","name":"TRUNGKY"}'::jsonb, '{"kind":"player","name":"(NH4)2HPO4 0.01M"}'::jsonb),
  ('bd-md-7', 'bd-md', 7, 'Vòng 1/8', 1, null, '{"kind":"player","name":"PĐ"}'::jsonb, '{"kind":"winner","match":2}'::jsonb),
  ('bd-md-8', 'bd-md', 8, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Cơm Xiên Nướng"}'::jsonb, '{"kind":"player","name":"K55"}'::jsonb),
  ('bd-md-9', 'bd-md', 9, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Newbie"}'::jsonb, '{"kind":"player","name":"016"}'::jsonb),
  ('bd-md-10', 'bd-md', 10, 'Vòng 1/8', 1, null, '{"kind":"player","name":"Đẹp trai dai dáng"}'::jsonb, '{"kind":"player","name":"301"}'::jsonb),
  ('bd-md-11', 'bd-md', 11, 'Tứ kết', 2, null, '{"kind":"winner","match":3}'::jsonb, '{"kind":"winner","match":4}'::jsonb),
  ('bd-md-12', 'bd-md', 12, 'Tứ kết', 2, null, '{"kind":"winner","match":5}'::jsonb, '{"kind":"winner","match":6}'::jsonb),
  ('bd-md-13', 'bd-md', 13, 'Tứ kết', 2, null, '{"kind":"winner","match":7}'::jsonb, '{"kind":"winner","match":8}'::jsonb),
  ('bd-md-14', 'bd-md', 14, 'Tứ kết', 2, null, '{"kind":"winner","match":9}'::jsonb, '{"kind":"winner","match":10}'::jsonb),
  ('bd-md-15', 'bd-md', 15, 'Bán kết', 3, null, '{"kind":"winner","match":11}'::jsonb, '{"kind":"winner","match":12}'::jsonb),
  ('bd-md-16', 'bd-md', 16, 'Bán kết', 3, null, '{"kind":"winner","match":13}'::jsonb, '{"kind":"winner","match":14}'::jsonb),
  ('bd-md-17', 'bd-md', 17, 'Tranh hạng Ba', 4, null, '{"kind":"loser","match":15}'::jsonb, '{"kind":"loser","match":16}'::jsonb),
  ('bd-md-18', 'bd-md', 18, 'Chung kết', 5, null, '{"kind":"winner","match":15}'::jsonb, '{"kind":"winner","match":16}'::jsonb),
  ('bd-wd-1', 'bd-wd', 1, 'Vòng 1/8', 0, null, '{"kind":"player","name":"khó thở"}'::jsonb, '{"kind":"player","name":"Trâu nhéo"}'::jsonb),
  ('bd-wd-2', 'bd-wd', 2, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Hội đồng len"}'::jsonb, '{"kind":"player","name":"Badgirl"}'::jsonb),
  ('bd-wd-3', 'bd-wd', 3, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Mẹ già con trẻ"}'::jsonb, '{"kind":"player","name":"những chú chó cứu hộ"}'::jsonb),
  ('bd-wd-4', 'bd-wd', 4, 'Vòng 1/8', 0, null, '{"kind":"player","name":"HY HY"}'::jsonb, '{"kind":"player","name":"LV"}'::jsonb),
  ('bd-wd-5', 'bd-wd', 5, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Hoa Ngọc"}'::jsonb, '{"kind":"player","name":"Hải Chị Hải Em"}'::jsonb),
  ('bd-wd-6', 'bd-wd', 6, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Cựu sinh viên"}'::jsonb, '{"kind":"player","name":"Con chuột dũng mãnh"}'::jsonb),
  ('bd-wd-7', 'bd-wd', 7, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Ri Răng Rứa"}'::jsonb, '{"kind":"player","name":"HUYỀN THOẠI SỐNG"}'::jsonb),
  ('bd-wd-8', 'bd-wd', 8, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Dzàng"}'::jsonb, '{"kind":"player","name":"Người già 109"}'::jsonb),
  ('bd-wd-9', 'bd-wd', 9, 'Tứ kết', 1, null, '{"kind":"winner","match":1}'::jsonb, '{"kind":"winner","match":2}'::jsonb),
  ('bd-wd-10', 'bd-wd', 10, 'Tứ kết', 1, null, '{"kind":"winner","match":3}'::jsonb, '{"kind":"winner","match":4}'::jsonb),
  ('bd-wd-11', 'bd-wd', 11, 'Tứ kết', 1, null, '{"kind":"winner","match":5}'::jsonb, '{"kind":"winner","match":6}'::jsonb),
  ('bd-wd-12', 'bd-wd', 12, 'Tứ kết', 1, null, '{"kind":"winner","match":7}'::jsonb, '{"kind":"winner","match":8}'::jsonb),
  ('bd-wd-13', 'bd-wd', 13, 'Bán kết', 2, null, '{"kind":"winner","match":9}'::jsonb, '{"kind":"winner","match":10}'::jsonb),
  ('bd-wd-14', 'bd-wd', 14, 'Bán kết', 2, null, '{"kind":"winner","match":11}'::jsonb, '{"kind":"winner","match":12}'::jsonb),
  ('bd-wd-15', 'bd-wd', 15, 'Chung kết', 3, null, '{"kind":"winner","match":13}'::jsonb, '{"kind":"winner","match":14}'::jsonb),
  ('bd-xd-1', 'bd-xd', 1, 'Vòng 1/8', 0, null, '{"kind":"player","name":"hcv"}'::jsonb, '{"kind":"player","name":"Biện chứng duy vật"}'::jsonb),
  ('bd-xd-2', 'bd-xd', 2, 'Vòng 1/8', 0, null, '{"kind":"player","name":"K110"}'::jsonb, '{"kind":"player","name":"K57"}'::jsonb),
  ('bd-xd-3', 'bd-xd', 3, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Dzàng"}'::jsonb, '{"kind":"player","name":"k55"}'::jsonb),
  ('bd-xd-4', 'bd-xd', 4, 'Vòng 1/8', 0, null, '{"kind":"player","name":"K56"}'::jsonb, '{"kind":"player","name":"KHÔNG NGÁN MỘT AI"}'::jsonb),
  ('bd-xd-5', 'bd-xd', 5, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Thần hủy diệt"}'::jsonb, '{"kind":"player","name":"Phatnhi"}'::jsonb),
  ('bd-xd-6', 'bd-xd', 6, 'Vòng 1/8', 0, null, '{"kind":"player","name":"Chồng ghét vợ lây"}'::jsonb, '{"kind":"player","name":"nbkers"}'::jsonb),
  ('bd-xd-7', 'bd-xd', 7, 'Tứ kết', 1, null, '{"kind":"player","name":"DUOPLE TẠ"}'::jsonb, '{"kind":"winner","match":1}'::jsonb),
  ('bd-xd-8', 'bd-xd', 8, 'Tứ kết', 1, null, '{"kind":"winner","match":2}'::jsonb, '{"kind":"winner","match":3}'::jsonb),
  ('bd-xd-9', 'bd-xd', 9, 'Tứ kết', 1, null, '{"kind":"player","name":"K75"}'::jsonb, '{"kind":"winner","match":4}'::jsonb),
  ('bd-xd-10', 'bd-xd', 10, 'Tứ kết', 1, null, '{"kind":"winner","match":5}'::jsonb, '{"kind":"winner","match":6}'::jsonb),
  ('bd-xd-11', 'bd-xd', 11, 'Bán kết', 2, null, '{"kind":"winner","match":7}'::jsonb, '{"kind":"winner","match":8}'::jsonb),
  ('bd-xd-12', 'bd-xd', 12, 'Bán kết', 2, null, '{"kind":"winner","match":9}'::jsonb, '{"kind":"winner","match":10}'::jsonb),
  ('bd-xd-13', 'bd-xd', 13, 'Chung kết', 3, null, '{"kind":"winner","match":11}'::jsonb, '{"kind":"winner","match":12}'::jsonb),
  ('tt-men-1', 'tt-men', 1, 'Lượt 1', 0, 'A', '{"kind":"player","name":"Brendan"}'::jsonb, '{"kind":"player","name":"Lê Công Phúc"}'::jsonb),
  ('tt-men-2', 'tt-men', 2, 'Lượt 1', 0, 'B', '{"kind":"player","name":"Nguyễn Quốc Kiệt"}'::jsonb, '{"kind":"player","name":"Trần Trung Toàn"}'::jsonb),
  ('tt-men-3', 'tt-men', 3, 'Lượt 1', 0, 'C', '{"kind":"player","name":"Dương Trần Anh Tú"}'::jsonb, '{"kind":"player","name":"Nguyễn Phúc Hậu"}'::jsonb),
  ('tt-men-4', 'tt-men', 4, 'Lượt 1', 0, 'C', '{"kind":"player","name":"Nguyễn Bá Việt Tuấn"}'::jsonb, '{"kind":"player","name":"Đỗ Văn Đức Đạt"}'::jsonb),
  ('tt-men-5', 'tt-men', 5, 'Lượt 1', 0, 'D', '{"kind":"player","name":"Nguyễn Nam Trung"}'::jsonb, '{"kind":"player","name":"Nguyễn Võ Song Toàn"}'::jsonb),
  ('tt-men-6', 'tt-men', 6, 'Lượt 1', 0, 'D', '{"kind":"player","name":"Nguyễn Quốc Nguyên"}'::jsonb, '{"kind":"player","name":"Nguyễn Mạnh Toàn"}'::jsonb),
  ('tt-men-7', 'tt-men', 7, 'Lượt 2', 1, 'A', '{"kind":"player","name":"Lê Công Phúc"}'::jsonb, '{"kind":"player","name":"Nguyễn Văn Thương"}'::jsonb),
  ('tt-men-8', 'tt-men', 8, 'Lượt 2', 1, 'B', '{"kind":"player","name":"Trần Trung Toàn"}'::jsonb, '{"kind":"player","name":"Huỳnh Phúc Quang Tú"}'::jsonb),
  ('tt-men-9', 'tt-men', 9, 'Lượt 2', 1, 'C', '{"kind":"player","name":"Dương Trần Anh Tú"}'::jsonb, '{"kind":"player","name":"Nguyễn Bá Việt Tuấn"}'::jsonb),
  ('tt-men-10', 'tt-men', 10, 'Lượt 2', 1, 'C', '{"kind":"player","name":"Đỗ Văn Đức Đạt"}'::jsonb, '{"kind":"player","name":"Nguyễn Phúc Hậu"}'::jsonb),
  ('tt-men-11', 'tt-men', 11, 'Lượt 2', 1, 'D', '{"kind":"player","name":"Nguyễn Mạnh Toàn"}'::jsonb, '{"kind":"player","name":"Nguyễn Nam Trung"}'::jsonb),
  ('tt-men-12', 'tt-men', 12, 'Lượt 2', 1, 'D', '{"kind":"player","name":"Nguyễn Võ Song Toàn"}'::jsonb, '{"kind":"player","name":"Nguyễn Quốc Nguyên"}'::jsonb),
  ('tt-men-13', 'tt-men', 13, 'Lượt 3', 2, 'A', '{"kind":"player","name":"Nguyễn Văn Thương"}'::jsonb, '{"kind":"player","name":"Brendan"}'::jsonb),
  ('tt-men-14', 'tt-men', 14, 'Lượt 3', 2, 'B', '{"kind":"player","name":"Huỳnh Phúc Quang Tú"}'::jsonb, '{"kind":"player","name":"Nguyễn Quốc Kiệt"}'::jsonb),
  ('tt-men-15', 'tt-men', 15, 'Lượt 3', 2, 'C', '{"kind":"player","name":"Đỗ Văn Đức Đạt"}'::jsonb, '{"kind":"player","name":"Dương Trần Anh Tú"}'::jsonb),
  ('tt-men-16', 'tt-men', 16, 'Lượt 3', 2, 'C', '{"kind":"player","name":"Nguyễn Phúc Hậu"}'::jsonb, '{"kind":"player","name":"Nguyễn Bá Việt Tuấn"}'::jsonb),
  ('tt-men-17', 'tt-men', 17, 'Lượt 3', 2, 'D', '{"kind":"player","name":"Nguyễn Nam Trung"}'::jsonb, '{"kind":"player","name":"Nguyễn Quốc Nguyên"}'::jsonb),
  ('tt-men-18', 'tt-men', 18, 'Lượt 3', 2, 'D', '{"kind":"player","name":"Nguyễn Mạnh Toàn"}'::jsonb, '{"kind":"player","name":"Nguyễn Võ Song Toàn"}'::jsonb),
  ('tt-men-19', 'tt-men', 19, 'Tứ kết', 3, null, '{"kind":"pool","pool":"A","place":1}'::jsonb, '{"kind":"pool","pool":"B","place":2}'::jsonb),
  ('tt-men-20', 'tt-men', 20, 'Tứ kết', 3, null, '{"kind":"pool","pool":"C","place":1}'::jsonb, '{"kind":"pool","pool":"D","place":2}'::jsonb),
  ('tt-men-21', 'tt-men', 21, 'Tứ kết', 3, null, '{"kind":"pool","pool":"B","place":1}'::jsonb, '{"kind":"pool","pool":"A","place":2}'::jsonb),
  ('tt-men-22', 'tt-men', 22, 'Tứ kết', 3, null, '{"kind":"pool","pool":"D","place":1}'::jsonb, '{"kind":"pool","pool":"C","place":2}'::jsonb),
  ('tt-men-23', 'tt-men', 23, 'Bán kết', 4, null, '{"kind":"winner","match":19}'::jsonb, '{"kind":"winner","match":20}'::jsonb),
  ('tt-men-24', 'tt-men', 24, 'Bán kết', 4, null, '{"kind":"winner","match":21}'::jsonb, '{"kind":"winner","match":22}'::jsonb),
  ('tt-men-25', 'tt-men', 25, 'Chung kết', 5, null, '{"kind":"winner","match":23}'::jsonb, '{"kind":"winner","match":24}'::jsonb),
  ('tt-women-1', 'tt-women', 1, 'Lượt 1', 0, 'A', '{"kind":"player","name":"Lê Thị Như Quỳnh"}'::jsonb, '{"kind":"player","name":"Dương Thị Tú Yến"}'::jsonb),
  ('tt-women-2', 'tt-women', 2, 'Lượt 1', 0, 'B', '{"kind":"player","name":"Huỳnh Thanh Tuyền"}'::jsonb, '{"kind":"player","name":"Dương Khả Vân"}'::jsonb),
  ('tt-women-3', 'tt-women', 3, 'Lượt 1', 0, 'C', '{"kind":"player","name":"Nguyễn Bá Minh Vy"}'::jsonb, '{"kind":"player","name":"Châu Huệ Mẫn"}'::jsonb),
  ('tt-women-4', 'tt-women', 4, 'Lượt 2', 1, 'A', '{"kind":"player","name":"Dương Thị Tú Yến"}'::jsonb, '{"kind":"player","name":"Nguyễn Ngọc Thanh Tuyền"}'::jsonb),
  ('tt-women-5', 'tt-women', 5, 'Lượt 2', 1, 'B', '{"kind":"player","name":"Dương Khả Vân"}'::jsonb, '{"kind":"player","name":"Lê Thị Triều Mến"}'::jsonb),
  ('tt-women-6', 'tt-women', 6, 'Lượt 2', 1, 'C', '{"kind":"player","name":"Châu Huệ Mẫn"}'::jsonb, '{"kind":"player","name":"Trần Thị Kim Hồng"}'::jsonb),
  ('tt-women-7', 'tt-women', 7, 'Lượt 3', 2, 'A', '{"kind":"player","name":"Nguyễn Ngọc Thanh Tuyền"}'::jsonb, '{"kind":"player","name":"Lê Thị Như Quỳnh"}'::jsonb),
  ('tt-women-8', 'tt-women', 8, 'Lượt 3', 2, 'B', '{"kind":"player","name":"Lê Thị Triều Mến"}'::jsonb, '{"kind":"player","name":"Huỳnh Thanh Tuyền"}'::jsonb),
  ('tt-women-9', 'tt-women', 9, 'Lượt 3', 2, 'C', '{"kind":"player","name":"Trần Thị Kim Hồng"}'::jsonb, '{"kind":"player","name":"Nguyễn Bá Minh Vy"}'::jsonb),
  ('tt-women-10', 'tt-women', 10, 'Tứ kết', 3, null, '{"kind":"pool","pool":"C","place":2}'::jsonb, '{"kind":"pool","pool":"B","place":2}'::jsonb),
  ('tt-women-11', 'tt-women', 11, 'Tứ kết', 3, null, '{"kind":"pool","pool":"C","place":1}'::jsonb, '{"kind":"pool","pool":"A","place":2}'::jsonb),
  ('tt-women-12', 'tt-women', 12, 'Bán kết', 4, null, '{"kind":"pool","pool":"A","place":1}'::jsonb, '{"kind":"winner","match":10}'::jsonb),
  ('tt-women-13', 'tt-women', 13, 'Bán kết', 4, null, '{"kind":"pool","pool":"B","place":1}'::jsonb, '{"kind":"winner","match":11}'::jsonb),
  ('tt-women-14', 'tt-women', 14, 'Chung kết', 5, null, '{"kind":"winner","match":12}'::jsonb, '{"kind":"winner","match":13}'::jsonb);

-- 2. A result moves its match to "finished"; clearing it moves the match back.
create function private.tournament_result_state() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.tournament_matches set state = 'scheduled', live_score = '', updated_at = now() where match_id = old.match_id;
    return old;
  end if;
  update public.tournament_matches set state = case when new.winner is null then state else 'finished' end,
    live_score = coalesce(new.score, ''), updated_at = now() where match_id = new.match_id;
  return new;
end $$;
create trigger tournament_results_state after insert or update or delete on public.tournament_match_results
  for each row execute function private.tournament_result_state();
update public.tournament_matches m set state = 'finished', live_score = r.score
from public.tournament_match_results r where r.match_id = m.match_id and r.winner is not null;

-- 3. What every signed-in person reads: the contents, their pools and matches, in order.
create function public.get_tournament_structure() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when (select auth.uid()) is null then null else coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'sport', c.sport, 'format', c.format_note, 'status', c.status, 'playDate', c.play_date,
    'pools', c.pools,
    'matches', coalesce((select jsonb_agg(jsonb_build_object(
        'number', m.number, 'round', m.round, 'roundOrder', m.round_order, 'pool', m.pool, 'a', m.side_a, 'b', m.side_b,
        'scheduledAt', m.scheduled_at, 'court', m.court, 'state', m.state, 'liveScore', m.live_score)
      order by m.round_order, m.number) from public.tournament_matches m where m.category_id = c.id), '[]'::jsonb)
  ) order by c.sort_order, c.id) filter (where c.status <> 'hidden' or public.is_feedback_recipient()), '[]'::jsonb) end
  from public.tournament_categories c
$$;

create function private.tournament_emit(p_match_id text) returns void
language sql security definer set search_path = '' as $$
  select realtime.send(jsonb_build_object('match_id', p_match_id), 'updated', 'tournaments', true)
$$;

-- 4. The admin runs each match: open betting, start (betting locks), live score, then the result.
create or replace function public.open_tournament_bet_market(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); match_state text;
begin
  select m.state into match_state from public.tournament_matches m where m.match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  if match_state <> 'scheduled' then raise exception 'match already started'; end if;
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  insert into public.tournament_bet_markets(match_id, status) values (p_match_id, 'open')
  on conflict (match_id) do update set status = 'open', winning_side = null, participant_count = 0, stake_a = 0, stake_b = 0, updated_at = now(), resolved_at = null
  where public.tournament_bet_markets.status = 'cancelled';
  if not exists (select 1 from public.tournament_bet_markets market where market.match_id = p_match_id and market.status = 'open') then
    raise exception 'bet market cannot be opened';
  end if;
  perform private.tournament_emit(p_match_id);
end $$;

create function public.admin_start_tournament_match(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  update public.tournament_matches set state = 'live', updated_at = now() where match_id = p_match_id and state = 'scheduled';
  if not found then raise exception 'match cannot start'; end if;
  update public.tournament_bet_markets set status = 'locked', updated_at = now() where match_id = p_match_id and status = 'open';
  perform private.tournament_emit(p_match_id);
end $$;

create function public.admin_set_tournament_live_score(p_match_id text, p_score text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  update public.tournament_matches set live_score = left(trim(coalesce(p_score, '')), 40), updated_at = now()
  where match_id = p_match_id and state = 'live';
  if not found then raise exception 'match is not live'; end if;
  perform private.tournament_emit(p_match_id);
end $$;

-- Started by mistake: back to "scheduled", betting stays locked until the admin opens it again.
create function public.admin_unstart_tournament_match(p_match_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  update public.tournament_matches set state = 'scheduled', live_score = '', updated_at = now() where match_id = p_match_id and state = 'live';
  if not found then raise exception 'match is not live'; end if;
  perform private.tournament_emit(p_match_id);
end $$;

-- A prediction is only for a match that exists and has not started.
create or replace function public.vote_tournament_match(p_match_id text, p_pick text)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); match_state text;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select m.state into match_state from public.tournament_matches m where m.match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  if p_pick not in ('a', 'b') then raise exception 'invalid vote'; end if;
  if match_state <> 'scheduled' or exists(select 1 from public.tournament_match_results r where r.match_id = p_match_id and r.winner is not null) then
    raise exception 'voting is closed';
  end if;
  insert into public.tournament_match_votes(match_id, user_id, pick)
  values (p_match_id, me, p_pick)
  on conflict (match_id, user_id) do update set pick = excluded.pick, updated_at = now();
  perform private.tournament_emit(p_match_id);
end $$;

-- 5. A bet is final: only on a market the admin opened, before the match starts, once per match.
create or replace function public.place_tournament_bet(p_match_id text, p_side text, p_stake bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid()); house_balance bigint; wallet_balance bigint; market_status text; match_state text;
  old_a bigint; old_b bigint; next_a bigint; next_b bigint; reserved bigint;
begin
  if me is null then raise exception 'not authenticated'; end if;
  if public.is_feedback_recipient() then raise exception 'admin cannot bet'; end if;
  if p_side is null or p_side not in ('a', 'b') or p_stake is null or p_stake < 1 or p_stake > 1000000 then raise exception 'invalid bet'; end if;
  select treasury.balance into house_balance from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  select m.state into match_state from public.tournament_matches m where m.match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  select market.status into market_status from public.tournament_bet_markets market where market.match_id = p_match_id for update;
  if market_status is null or market_status <> 'open' or match_state <> 'scheduled' then raise exception 'betting is closed'; end if;
  if exists (select 1 from public.tournament_bets bet where bet.match_id = p_match_id and bet.user_id = me) then raise exception 'bet already placed'; end if;
  perform private.ensure_tournament_coin_wallet(me);
  select wallet.balance into wallet_balance from public.tournament_coin_wallets wallet where wallet.user_id = me for update;
  if wallet_balance < p_stake then raise exception 'not enough coins'; end if;

  select coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0), coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0)
  into old_a, old_b from public.tournament_bets bet where bet.match_id = p_match_id;
  next_a := old_a + case when p_side = 'a' then p_stake else 0 end;
  next_b := old_b + case when p_side = 'b' then p_stake else 0 end;
  select coalesce(sum(abs(exposure.stake_a - exposure.stake_b)), 0) into reserved
  from (
    select market.match_id,
      coalesce(sum(bet.stake) filter (where bet.side = 'a'), 0) as stake_a,
      coalesce(sum(bet.stake) filter (where bet.side = 'b'), 0) as stake_b
    from public.tournament_bet_markets market
    left join public.tournament_bets bet on bet.match_id = market.match_id
    where market.status in ('open', 'locked') group by market.match_id
  ) exposure;
  if reserved - abs(old_a - old_b) + abs(next_a - next_b) > house_balance then raise exception 'house reserve limit reached'; end if;

  update public.tournament_coin_wallets set balance = balance - p_stake, updated_at = now() where user_id = me;
  insert into public.tournament_coin_ledger(user_id, delta, reason, match_id) values (me, -p_stake, 'wager', p_match_id);
  insert into public.tournament_bets(match_id, user_id, side, stake) values (p_match_id, me, p_side, p_stake);
  update public.tournament_bet_markets set updated_at = now() where match_id = p_match_id;
  perform private.tournament_emit(p_match_id);
end $$;

-- 6. Coins between members, and the admin's hand on every wallet.
alter table public.tournament_coin_ledger drop constraint if exists tournament_coin_ledger_reason_check;
alter table public.tournament_coin_ledger add constraint tournament_coin_ledger_reason_check
  check (reason in ('starter', 'wager', 'refund', 'payout', 'topup', 'transfer_in', 'transfer_out', 'adjust'));
alter table public.tournament_coin_ledger add column if not exists note text check (note is null or length(note) <= 80);
create index if not exists tournament_coin_ledger_by_user on public.tournament_coin_ledger(user_id, created_at desc);

create table public.tournament_coin_transfers (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references public.profiles(id) on delete cascade,
  to_user uuid not null references public.profiles(id) on delete cascade,
  amount bigint not null check (amount between 1 and 10000),
  kind text not null check (kind in ('gift', 'ask')),
  status text not null check (status in ('pending', 'done', 'declined', 'cancelled')),
  note text check (note is null or length(note) <= 80),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check (from_user <> to_user)
);
create index tournament_coin_transfers_from on public.tournament_coin_transfers(from_user, created_at desc);
create index tournament_coin_transfers_to on public.tournament_coin_transfers(to_user, created_at desc);
-- An ask waits for the person asked; one at a time per pair.
create unique index tournament_one_pending_ask_per_pair on public.tournament_coin_transfers(to_user, from_user) where status = 'pending';
alter table public.tournament_coin_transfers enable row level security;
revoke all on public.tournament_coin_transfers from public, anon, authenticated;

-- Moves coins between two wallets, both locked in id order so two transfers cannot deadlock.
create function private.move_tournament_coins(p_from uuid, p_to uuid, p_amount bigint, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare available bigint;
begin
  perform private.ensure_tournament_coin_wallet(p_from);
  perform private.ensure_tournament_coin_wallet(p_to);
  perform 1 from public.tournament_coin_wallets w where w.user_id in (p_from, p_to) order by w.user_id for update;
  select w.balance into available from public.tournament_coin_wallets w where w.user_id = p_from;
  if available < p_amount then raise exception 'not enough coins'; end if;
  update public.tournament_coin_wallets set balance = balance - p_amount, updated_at = now() where user_id = p_from;
  update public.tournament_coin_wallets set balance = balance + p_amount, updated_at = now() where user_id = p_to;
  if (select balance from public.tournament_coin_wallets where user_id = p_to) > 1000000000 then raise exception 'wallet balance limit reached'; end if;
  insert into public.tournament_coin_ledger(user_id, delta, reason, actor_id, note) values
    (p_from, -p_amount, 'transfer_out', p_to, p_note), (p_to, p_amount, 'transfer_in', p_from, p_note);
end $$;

create function private.tournament_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(p.display_name, ''), p.username, 'Người dùng') from public.profiles p where p.id = p_user
$$;

create function public.send_tournament_coins(p_to uuid, p_amount bigint, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); note text := nullif(left(trim(coalesce(p_note, '')), 80), '');
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_to is null or p_to = me or not exists (select 1 from public.profiles p where p.id = p_to) then raise exception 'choose a different member'; end if;
  if private.is_blocked_between(me, p_to) then raise exception 'choose a different member'; end if;
  if p_amount is null or p_amount not between 1 and 10000 then raise exception 'amount must be 1 to 10000'; end if;
  perform private.move_tournament_coins(me, p_to, p_amount, note);
  insert into public.tournament_coin_transfers(from_user, to_user, amount, kind, status, note, decided_at) values (me, p_to, p_amount, 'gift', 'done', note, now());
  perform private.notify(p_to, 'tournament_coin', private.tournament_name(me) || ' gửi bạn ' || p_amount || ' xu', coalesce(note, ''),
    '/tournaments/coins', 'tournament-gift:' || gen_random_uuid()::text);
  perform private.tournament_emit('coins-0');
end $$;

-- me asks p_from to give me coins.
create function public.ask_tournament_coins(p_from uuid, p_amount bigint, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); ask_id uuid; note text := nullif(left(trim(coalesce(p_note, '')), 80), '');
begin
  if me is null then raise exception 'not authenticated'; end if;
  if p_from is null or p_from = me or not exists (select 1 from public.profiles p where p.id = p_from) then raise exception 'choose a different member'; end if;
  if private.is_blocked_between(me, p_from) then raise exception 'choose a different member'; end if;
  if p_amount is null or p_amount not between 1 and 10000 then raise exception 'amount must be 1 to 10000'; end if;
  if (select count(*) from public.tournament_coin_transfers t where t.to_user = me and t.kind = 'ask' and t.created_at > now() - interval '1 day') >= 20 then
    raise exception 'too many coin asks';
  end if;
  if exists (select 1 from public.tournament_coin_transfers t where t.to_user = me and t.from_user = p_from and t.status = 'pending') then
    raise exception 'a request is already pending';
  end if;
  insert into public.tournament_coin_transfers(from_user, to_user, amount, kind, status, note) values (p_from, me, p_amount, 'ask', 'pending', note)
  returning id into ask_id;
  perform private.notify(p_from, 'tournament_coin', private.tournament_name(me) || ' xin bạn ' || p_amount || ' xu', coalesce(note, ''),
    '/tournaments/coins', 'tournament-ask:' || ask_id::text);
  perform private.emit(p_from, 'tournaments');
  return ask_id;
end $$;

create function public.answer_tournament_coin_ask(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); ask public.tournament_coin_transfers%rowtype;
begin
  if me is null then raise exception 'not authenticated'; end if;
  select * into ask from public.tournament_coin_transfers t where t.id = p_id and t.from_user = me and t.kind = 'ask' and t.status = 'pending' for update;
  if not found then raise exception 'coin request not found'; end if;
  if p_accept then perform private.move_tournament_coins(me, ask.to_user, ask.amount, ask.note); end if;
  update public.tournament_coin_transfers set status = case when p_accept then 'done' else 'declined' end, decided_at = now() where id = p_id;
  perform private.notify(ask.to_user, 'tournament_coin',
    case when p_accept then private.tournament_name(me) || ' đã gửi bạn ' || ask.amount || ' xu' else private.tournament_name(me) || ' chưa đồng ý cho xu' end,
    '', '/tournaments/coins', 'tournament-ask-answer:' || p_id::text);
  perform private.emit(ask.to_user, 'tournaments');
  perform private.tournament_emit('coins-0');
end $$;

create function public.cancel_tournament_coin_ask(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  update public.tournament_coin_transfers set status = 'cancelled', decided_at = now() where id = p_id and to_user = me and kind = 'ask' and status = 'pending';
  if not found then raise exception 'coin request not found'; end if;
end $$;

create function public.list_tournament_coin_transfers() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'status', t.status, 'amount', t.amount, 'note', t.note,
      'createdAt', t.created_at, 'incoming', t.to_user = (select auth.uid()),
      'otherId', case when t.to_user = (select auth.uid()) then t.from_user else t.to_user end,
      'otherName', private.tournament_name(case when t.to_user = (select auth.uid()) then t.from_user else t.to_user end))
    order by t.status = 'pending' desc, t.created_at desc), '[]'::jsonb)
  from (select * from public.tournament_coin_transfers t
        where (select auth.uid()) in (t.from_user, t.to_user) order by t.status = 'pending' desc, t.created_at desc limit 40) t
$$;

-- Every member's wallet, richest first. The caller's own wallet exists from the first look.
create function public.list_tournament_coin_board() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null then raise exception 'not authenticated'; end if;
  perform private.ensure_tournament_coin_wallet(me);
  return (select coalesce(jsonb_agg(jsonb_build_object('rank', ranked.place, 'userId', ranked.user_id, 'name', ranked.name, 'avatarUrl', ranked.avatar_url,
      'balance', ranked.balance, 'inPlay', ranked.in_play, 'isMe', ranked.user_id = me) order by ranked.place), '[]'::jsonb)
    from (
      select w.user_id, coalesce(nullif(p.display_name, ''), p.username, 'Người dùng') as name, p.avatar_url, w.balance,
        coalesce((select sum(b.stake) from public.tournament_bets b join public.tournament_bet_markets k on k.match_id = b.match_id
          where b.user_id = w.user_id and k.status in ('open', 'locked')), 0)::bigint as in_play,
        (row_number() over (order by w.balance desc, w.user_id))::integer as place
      from public.tournament_coin_wallets w join public.profiles p on p.id = w.user_id
      where w.user_id = me or not private.is_blocked_between(w.user_id, me)
    ) ranked);
end $$;

create function public.admin_adjust_tournament_coins(p_user uuid, p_delta bigint, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); next_balance bigint;
begin
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000000 then raise exception 'invalid amount'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then raise exception 'choose a different member'; end if;
  perform private.ensure_tournament_coin_wallet(p_user);
  update public.tournament_coin_wallets set balance = balance + p_delta, updated_at = now()
  where user_id = p_user and balance + p_delta between 0 and 1000000000 returning balance into next_balance;
  if not found then raise exception 'not enough coins'; end if;
  insert into public.tournament_coin_ledger(user_id, delta, reason, actor_id, note) values (p_user, p_delta, 'adjust', me, nullif(left(trim(coalesce(p_note, '')), 80), ''));
  perform private.notify(p_user, 'tournament_coin', case when p_delta > 0 then 'Admin đã cộng ' || p_delta || ' xu vào ví hội thao.' else 'Admin đã trừ ' || (-p_delta) || ' xu khỏi ví hội thao.' end,
    coalesce(nullif(trim(coalesce(p_note, '')), ''), ''), '/tournaments/coins', 'tournament-adjust:' || gen_random_uuid()::text);
  perform private.tournament_emit('coins-0');
  return next_balance;
end $$;

create function public.admin_list_tournament_wallets() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('userId', p.id, 'name', coalesce(nullif(p.display_name, ''), p.username, 'Người dùng'),
      'username', p.username, 'balance', coalesce(w.balance, 0), 'hasWallet', w.user_id is not null,
      'inPlay', coalesce((select sum(b.stake) from public.tournament_bets b join public.tournament_bet_markets k on k.match_id = b.match_id
        where b.user_id = p.id and k.status in ('open', 'locked')), 0),
      'lastActivity', (select max(l.created_at) from public.tournament_coin_ledger l where l.user_id = p.id))
    order by coalesce(w.balance, 0) desc, p.display_name), '[]'::jsonb)
    from public.profiles p left join public.tournament_coin_wallets w on w.user_id = p.id);
end $$;

create function public.admin_tournament_ledger(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('delta', l.delta, 'reason', l.reason, 'matchId', l.match_id, 'note', l.note, 'createdAt', l.created_at)
    order by l.created_at desc), '[]'::jsonb)
    from (select * from public.tournament_coin_ledger l where l.user_id = p_user order by l.created_at desc limit 50) l);
end $$;

-- 7. Contents and athletes.
create function public.admin_update_tournament_category(p_id text, p_name text, p_status text, p_play_date date, p_sort integer) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  if p_status not in ('coming_soon', 'scheduled', 'live', 'finished', 'hidden') or length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'invalid content'; end if;
  update public.tournament_categories set name = trim(p_name), status = p_status, play_date = p_play_date, sort_order = coalesce(p_sort, sort_order), updated_at = now() where id = p_id;
  if not found then raise exception 'content not found'; end if;
  perform private.tournament_emit(p_id || '-0');
end $$;

create function public.admin_add_tournament_category(p_id text, p_name text, p_sport text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  if p_id is null or p_id !~ '^[a-z][a-z0-9-]{1,20}$' or length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'invalid content'; end if;
  insert into public.tournament_categories(id, name, sport, status, sort_order)
  values (p_id, trim(p_name), left(trim(coalesce(p_sport, '')), 40), 'coming_soon', (select coalesce(max(sort_order), 0) + 1 from public.tournament_categories));
  perform private.tournament_emit(p_id || '-0');
exception when unique_violation then raise exception 'content already exists';
end $$;

create function public.admin_delete_tournament_category(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); open_match text;
begin
  perform 1 from public.tournament_coin_treasury treasury where treasury.id = 1 for update;
  if not exists (select 1 from public.tournament_categories c where c.id = p_id) then raise exception 'content not found'; end if;
  for open_match in select k.match_id from public.tournament_bet_markets k join public.tournament_matches m on m.match_id = k.match_id
      where m.category_id = p_id and k.status in ('open', 'locked') loop
    perform private.refund_tournament_market(open_match);
  end loop;
  delete from public.tournament_match_votes v using public.tournament_matches m where m.match_id = v.match_id and m.category_id = p_id;
  delete from public.tournament_match_results r using public.tournament_matches m where m.match_id = r.match_id and m.category_id = p_id;
  delete from public.tournament_categories where id = p_id;
  perform private.tournament_emit(p_id || '-0');
end $$;

-- A new name for an athlete or a team, everywhere in one content: its match slots and its pools.
create function public.admin_rename_tournament_entrant(p_category_id text, p_old text, p_new text) returns integer
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin(); renamed integer := 0; changed integer;
begin
  if length(trim(coalesce(p_new, ''))) not between 1 and 60 or coalesce(p_old, '') = '' then raise exception 'invalid name'; end if;
  update public.tournament_matches set side_a = jsonb_set(side_a, '{name}', to_jsonb(trim(p_new))), updated_at = now()
  where category_id = p_category_id and side_a->>'kind' = 'player' and side_a->>'name' = p_old;
  get diagnostics changed = row_count; renamed := renamed + changed;
  update public.tournament_matches set side_b = jsonb_set(side_b, '{name}', to_jsonb(trim(p_new))), updated_at = now()
  where category_id = p_category_id and side_b->>'kind' = 'player' and side_b->>'name' = p_old;
  get diagnostics changed = row_count; renamed := renamed + changed;
  update public.tournament_categories c set pools = (
    select coalesce(jsonb_agg(jsonb_set(pool, '{entrants}', (
      select coalesce(jsonb_agg(case when e = p_old then to_jsonb(trim(p_new)) else to_jsonb(e) end), '[]'::jsonb)
      from jsonb_array_elements_text(pool->'entrants') e))), '[]'::jsonb)
    from jsonb_array_elements(c.pools) pool), updated_at = now()
  where c.id = p_category_id and c.pools::text like '%' || replace(p_old, '%', '') || '%';
  if renamed = 0 and not found then raise exception 'athlete not found'; end if;
  perform private.tournament_emit(p_category_id || '-0');
  return renamed;
end $$;

-- A match's time, court, and the names of sides that are players (not "winner of match n").
create function public.admin_set_tournament_match(p_match_id text, p_scheduled_at timestamptz, p_court text, p_side_a_name text default null, p_side_b_name text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := private.assert_tournament_admin();
begin
  update public.tournament_matches set scheduled_at = p_scheduled_at, court = nullif(left(trim(coalesce(p_court, '')), 20), ''),
    side_a = case when nullif(trim(coalesce(p_side_a_name, '')), '') is not null and side_a->>'kind' = 'player' then jsonb_set(side_a, '{name}', to_jsonb(left(trim(p_side_a_name), 60))) else side_a end,
    side_b = case when nullif(trim(coalesce(p_side_b_name, '')), '') is not null and side_b->>'kind' = 'player' then jsonb_set(side_b, '{name}', to_jsonb(left(trim(p_side_b_name), 60))) else side_b end,
    updated_at = now()
  where match_id = p_match_id;
  if not found then raise exception 'invalid match'; end if;
  perform private.tournament_emit(p_match_id);
end $$;

revoke all on function private.tournament_result_state(), private.tournament_emit(text), private.move_tournament_coins(uuid, uuid, bigint, text),
  private.tournament_name(uuid) from public, anon, authenticated;
revoke all on function public.get_tournament_structure(), public.admin_start_tournament_match(text), public.admin_set_tournament_live_score(text, text),
  public.admin_unstart_tournament_match(text), public.send_tournament_coins(uuid, bigint, text), public.ask_tournament_coins(uuid, bigint, text),
  public.answer_tournament_coin_ask(uuid, boolean), public.cancel_tournament_coin_ask(uuid), public.list_tournament_coin_transfers(),
  public.list_tournament_coin_board(), public.admin_adjust_tournament_coins(uuid, bigint, text), public.admin_list_tournament_wallets(),
  public.admin_tournament_ledger(uuid), public.admin_update_tournament_category(text, text, text, date, integer), public.admin_add_tournament_category(text, text, text),
  public.admin_delete_tournament_category(text), public.admin_rename_tournament_entrant(text, text, text),
  public.admin_set_tournament_match(text, timestamptz, text, text, text) from public, anon;
grant execute on function public.get_tournament_structure(), public.admin_start_tournament_match(text), public.admin_set_tournament_live_score(text, text),
  public.admin_unstart_tournament_match(text), public.send_tournament_coins(uuid, bigint, text), public.ask_tournament_coins(uuid, bigint, text),
  public.answer_tournament_coin_ask(uuid, boolean), public.cancel_tournament_coin_ask(uuid), public.list_tournament_coin_transfers(),
  public.list_tournament_coin_board(), public.admin_adjust_tournament_coins(uuid, bigint, text), public.admin_list_tournament_wallets(),
  public.admin_tournament_ledger(uuid), public.admin_update_tournament_category(text, text, text, date, integer), public.admin_add_tournament_category(text, text, text),
  public.admin_delete_tournament_category(text), public.admin_rename_tournament_entrant(text, text, text),
  public.admin_set_tournament_match(text, timestamptz, text, text, text) to authenticated;
