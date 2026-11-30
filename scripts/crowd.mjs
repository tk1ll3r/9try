// Crowd for Platform G. The board always stays on this machine: http://127.0.0.1:8791
//
//   npm run crowd                 local Supabase only
//   npm run crowd -- seed         create the local accounts, then exit
//   npm run crowd:product         the live project https://9try.gnouht.space uses
//   npm run crowd:product -- seed create the live accounts, then exit
//
// Product accounts use a password kept in .crowd/product.json (not in git). They friend
// each other, and @tk1ll3r when that profile exists. Usernames start with crowd_, which
// friend suggestions skip. Everyone still reads what they write in General. A run without
// --product still refuses any remote URL in .env.local.
//
// With XAI_API_KEY, or a line XAI_API_KEY=... in .crowd/ai.env, each line is written by
// grok-4.7. Without a key the board still takes exact lines at /api/general, /api/post and
// /api/scene. Actions go through the same RPCs as the app.

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { MODEL, think } from "./crowd-brain.mjs";
import { portrait } from "./crowd-face.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const crowdDir = join(root, ".crowd");

export const PASSWORD = "CrowdLocal!2026";
export const PORT = 8791;
const JWT_SECRET = "super-secret-jwt-token-with-at-least-32-characters-long";
const TICK_MS = 8000;
const OPERATOR_EMAIL = "tk1ll3r@local.test";
const MODES = ["studying", "studying", "free", "free", "coffee", "school", "gaming", "eating", "music", "working", "reading", "workout", "hangout", "busy"];
const MODE_MINUTES = [30, 60, 120, 120, 240];
const MODE_OPTIONS = ["free", "busy", "studying", "school", "working", "coffee", "eating", "drinks", "hangout", "shopping", "gaming", "billiards", "movie", "music", "reading", "workout", "sport", "moving", "sleeping"];

const FAMILIES = [["Nguyễn", "ng"], ["Trần", "tr"], ["Lê", "le"], ["Phạm", "ph"], ["Hoàng", "ho"], ["Phan", "pa"], ["Vũ", "vu"], ["Đặng", "da"], ["Bùi", "bu"], ["Đỗ", "do"], ["Ngô", "no"], ["Dương", "du"], ["Lý", "ly"], ["Đinh", "di"]];
const GIVENS = [["An", "an"], ["Bình", "binh"], ["Chi", "chi"], ["Dũng", "dung"], ["Giang", "giang"], ["Hà", "ha"], ["Hiếu", "hieu"], ["Khoa", "khoa"], ["Linh", "linh"], ["Mai", "mai"], ["Minh", "minh"], ["Nam", "nam"], ["Oanh", "oanh"], ["Phương", "phuong"], ["Quỳnh", "quynh"], ["Sơn", "son"], ["Trang", "trang"], ["Tuấn", "tuan"], ["Vy", "vy"], ["Yến", "yen"], ["Kiệt", "kiet"], ["Lam", "lam"], ["Nhi", "nhi"], ["Phúc", "phuc"], ["Thảo", "thao"], ["Khánh", "khanh"], ["My", "my"], ["Đạt", "dat"], ["Hương", "huong"], ["Long", "long"]];
const MIDDLES = ["Văn", "Thị", "Minh", "Ngọc", "Thanh", "Quốc", "Hoài", "Anh"];
const BIOS = [
  "Học tối, sáng hay quên thẻ phòng.",
  "Đá cầu sau ký túc, yếu nhưng có mặt.",
  "Nghe nhạc một mình ở hành lang.",
  "Làm bài nhóm rồi đói ngay.",
  "Hay ngồi cà phê tầng 1 cho có wifi.",
  "Chơi game khuya, sáng đi học muộn.",
  "Thích nấu mì lúc 11 giờ đêm.",
  "Ở thư viện hơn ở phòng.",
];
const INTERESTS = ["cầu lông", "cà phê", "game", "nhạc", "bóng đá", "phim", "code", "nấu ăn", "đọc truyện", "bida"];
const POSTS = [
  "Ai rảnh chiều nay đá cầu không, sân sau ktx",
  "Bài tập xác suất còn 2 câu, ai làm xong chưa",
  "Cà phê tầng 1 đông quá, ngồi dưới đất vậy",
  "Hết pin rồi mà quên sạc",
  "Tối nay ai xem đá không",
  "Mai kiểm tra 7h",
  "Có ai đi chợ không, mua hộ mì",
  "Phòng nóng quá, quạt hỏng",
  "Xong cái lab rồi, đói",
  "Mưa to, ai ở cổng đợi chung không",
  "Ngủ quên mất tiết",
  "Ai mượn sạc type c không",
  "Chiều rảnh đi bida đi",
  "Ăn cơm tầng 2 được không",
  "Bài nhóm còn phần tui chưa viết",
  "Xe buýt trễ 20 phút",
  "Ai có ảnh slide buổi sáng không",
  "Tối học chung thư viện không",
  "Game tối nay 9h, thiếu 1 người",
  "Vừa gặp thầy ở hành lang",
  "Còn ai thức không",
  "Sáng nay cà phê đắng quá",
  "Quên thẻ phòng ở phòng bạn",
  "Ai đi siêu thị không",
  "Chạy deadline tới 2 giờ sáng",
  "Sân cầu đông, qua sân trường vậy",
  "Hết tiền tháng này rồi",
  "Photo thẻ xong chưa, mai nộp hồ sơ",
  "Phòng êm, học được",
  "Ai biết phòng lab mở đến mấy giờ",
  "Trưa nay mì hay cơm",
  "Đang thiền 10 phút, đừng gọi",
  "Xong bài rồi, rảnh",
  "Mai trực nhật, đổi ca được không",
  "Wifi phòng yếu, xuống sảnh đây",
  "Ai giữ hộ balo một tiếng không",
];
const REPLIES = ["Đi", "Tui đi", "Để tui xem đã", "Gửi đề đi", "Chuẩn", "Haha", "Mai tính", "Được", "Tới", "Đang bận chút", "Ok 9h", "Phòng mấy", "Tui có sạc", "Để tui hỏi", "Ngủ đi", "Gửi ảnh đi"];
const DMS = ["Rảnh không", "Xuống canteen không", "Gửi tui đề với", "Tối học không", "Bạn ở đâu", "Đợi tui 5 phút", "Ok tới", "Ngủ chưa", "Mai nhắc tui nhé", "Có mặt chưa", "Tui đang ở thư viện", "Qua phòng tui lấy đồ", "Đi ăn không", "Bạn làm câu 3 chưa", "Tới sân chưa", "Gọi tui khi xong"];
const GENERAL = [
  "Ai còn ở thư viện không",
  "Mưa rồi, tui kẹt dưới cổng",
  "Tiết sau có điểm danh không",
  "Ai mang sạc type c không cho mượn",
  "Căng tin hết cơm tấm rồi",
  "Tối nay ai trực không",
  "Wifi sảnh mạnh hơn phòng",
  "Mai kiểm tra mở vở được không",
  "Ai thấy áo khoác đen ở ghế không",
  "Xuống sân sau một lát được không",
  "Phòng lab còn mở không",
  "Tui đang ở tầng 2",
  "Bài nhóm gửi tối nay nha",
  "Ai đi bộ về không, đi chung",
  "Hết pin, nhắn chậm",
  "Chiều rảnh thì qua sân cầu",
  "Có ai in bài giúp không",
  "Đói quá, ai ăn chung không",
  "Thầy chưa tới",
  "Ok, tui qua",
];

export function isLocalUrl(value) {
  const host = new URL(value).hostname;
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
}

export function people(count = 100, options = {}) {
  const emailDomain = options.emailDomain ?? "local.test";
  const usernamePrefix = options.usernamePrefix ?? "";
  return Array.from({ length: count }, (_, index) => {
    const family = FAMILIES[index % FAMILIES.length];
    const given = GIVENS[index % GIVENS.length];
    const middle = MIDDLES[index % MIDDLES.length];
    const slot = String(index + 1).padStart(3, "0");
    const username = `${usernamePrefix}${given[1]}${String(index + 1).padStart(2, "0")}`;
    const year = 2004 + (index % 4);
    const month = String((index % 12) + 1).padStart(2, "0");
    const day = String((index % 27) + 1).padStart(2, "0");
    return {
      slot,
      email: `crowd${slot}@${emailDomain}`,
      username,
      displayName: `${family[0]} ${middle} ${given[0]}`,
      bio: BIOS[index % BIOS.length],
      interests: [INTERESTS[index % INTERESTS.length], INTERESTS[(index + 3) % INTERESTS.length]],
      birthday: `${year}-${month}-${day}`,
    };
  });
}

/** Undirected friendships: each person is tied to the people a few seats away. */
export function friendPairs(count) {
  const seen = new Set();
  const pairs = [];
  for (let index = 0; index < count; index += 1) {
    for (const offset of [1, 2, 4, 9]) {
      const other = (index + offset) % count;
      const left = Math.min(index, other);
      const right = Math.max(index, other);
      const key = `${left}:${right}`;
      if (left !== right && !seen.has(key)) {
        seen.add(key);
        pairs.push([left, right]);
      }
    }
  }
  return pairs;
}

const pick = items => items[Math.floor(Math.random() * items.length)];

function signJwt(payload) {
  const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(payload)}`;
  return `${unsigned}.${createHmac("sha256", JWT_SECRET).update(unsigned).digest("base64url")}`;
}

function userToken(person) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({
    aud: "authenticated",
    exp: now + 60 * 60,
    iat: now,
    iss: "supabase-demo",
    sub: person.id,
    role: "authenticated",
    email: person.email,
  });
}

function readEnv() {
  const env = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")
    .map(line => line.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map(match => [match[1], match[2].trim()]));
  const url = env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321";
  if (!isLocalUrl(url)) {
    console.error("Từ chối: đám đông chỉ chạy trên Supabase của máy này.");
    process.exit(2);
  }
  const anonKey = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!anonKey) {
    console.error("Thiếu VITE_SUPABASE_PUBLISHABLE_KEY trong .env.local.");
    process.exit(2);
  }
  return { url, anonKey };
}

function wantedCount(argv) {
  const fromEnv = Number(process.env.CROWD_COUNT ?? 100);
  const flag = argv.indexOf("--count");
  const count = flag >= 0 ? Number(argv[flag + 1]) : fromEnv;
  if (!Number.isInteger(count) || count < 20 || count > 300) {
    console.error("--count nhận một số từ 20 đến 300.");
    process.exit(2);
  }
  return count;
}

async function listUsers(admin) {
  const users = [];
  for (let page = 1; page < 30; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 200) break;
  }
  return users;
}

async function pool(items, limit, worker) {
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const current = cursor;
      cursor += 1;
      await worker(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
}

async function seed(admin, roster, options = {}) {
  const password = options.password ?? PASSWORD;
  const existing = await listUsers(admin);
  const byEmail = new Map(existing.map(user => [user.email?.toLowerCase(), user]));
  await pool(roster, options.product ? 2 : 4, async person => {
    let user = byEmail.get(person.email);
    if (!user) {
      const { data, error } = await admin.auth.admin.createUser({
        email: person.email,
        password,
        email_confirm: true,
        user_metadata: { display_name: person.displayName, timezone: "Asia/Ho_Chi_Minh" },
      });
      if (error) throw new Error(`${person.email}: ${error.message}`);
      user = data.user;
    } else {
      const { error } = await admin.auth.admin.updateUserById(user.id, { password, email_confirm: true });
      if (error) throw new Error(`${person.email}: ${error.message}`);
    }
    person.id = user.id;
  });

  await pool(roster, 8, async person => {
    const face = portrait(Number(person.slot) - 1);
    const { error } = await admin.from("profiles").update({
      display_name: person.displayName,
      username: person.username,
      bio: person.bio,
      interests: person.interests,
      birthday: person.birthday,
      timezone: "Asia/Ho_Chi_Minh",
      avatar_url: face,
      avatar_thumb: face,
    }).eq("id", person.id);
    if (error) throw new Error(`${person.username}: ${error.message}`);
  });

  const ids = new Set(roster.map(person => person.id));
  const linked = new Set();
  let from = 0;
  for (;;) {
    const { data, error } = await admin.from("friendships").select("requester_id, addressee_id, status").range(from, from + 999);
    if (error) throw error;
    for (const row of data ?? []) {
      if (row.status !== "accepted") continue;
      if (!ids.has(row.requester_id) && row.requester_id) continue;
      const key = [row.requester_id, row.addressee_id].sort().join(":");
      if (ids.has(row.requester_id) && ids.has(row.addressee_id)) linked.add(key);
    }
    if (!data || data.length < 1000) break;
    from += 1000;
  }

  const rows = [];
  for (const [left, right] of friendPairs(roster.length)) {
    const a = roster[left].id;
    const b = roster[right].id;
    if (linked.has([a, b].sort().join(":"))) continue;
    rows.push({ requester_id: a, addressee_id: b, status: "accepted", responded_at: new Date().toISOString() });
  }
  for (let index = 0; index < rows.length; index += 100) {
    const { error } = await admin.from("friendships").insert(rows.slice(index, index + 100));
    if (error) throw error;
  }

  let operator = options.operatorUsername ? null : byEmail.get(OPERATOR_EMAIL);
  if (options.operatorUsername) {
    const found = await admin.from("profiles").select("id").eq("username", options.operatorUsername).maybeSingle();
    if (found.error) throw found.error;
    if (found.data) operator = { id: found.data.id };
  }
  const operatorLabel = options.operatorUsername ? `@${options.operatorUsername}` : OPERATOR_EMAIL;
  let operatorFriends = 0;
  if (operator) {
    const { data, error } = await admin.from("friendships").select("requester_id, addressee_id").or(`requester_id.eq.${operator.id},addressee_id.eq.${operator.id}`);
    if (error) throw error;
    const known = new Set((data ?? []).flatMap(row => [row.requester_id, row.addressee_id]));
    const extra = roster.filter(person => !known.has(person.id)).map(person => ({
      requester_id: operator.id, addressee_id: person.id, status: "accepted", responded_at: new Date().toISOString(),
    }));
    for (let index = 0; index < extra.length; index += 100) {
      const { error: insertError } = await admin.from("friendships").insert(extra.slice(index, index + 100));
      if (insertError) throw insertError;
    }
    operatorFriends = roster.length;
  }
  return { created: roster.length, newFriendships: rows.length, operatorFriends, operatorLabel };
}

function clientFor(url, anonKey, person) {
  if (!person.client) {
    if (!person.localJwt) throw new Error(`${person.username} chưa đăng nhập.`);
    person.client = createClient(url, anonKey, {
      accessToken: async () => userToken(person),
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return person.client;
}

async function rpc(url, anonKey, person, name, args) {
  const { data, error } = await clientFor(url, anonKey, person).rpc(name, args);
  if (error) throw new Error(`${person.username} ${name}: ${error.message}`);
  return data;
}

function note(state, line) {
  state.log.unshift({ at: new Date().toISOString(), line });
  if (state.log.length > 80) state.log.pop();
  console.log(line);
}

async function sharePresence(env, person) {
  await rpc(env.url, env.anonKey, person, "set_presence_sharing", {
    p_audience: "friends", p_viewer_ids: [], p_show_last_active: true,
  });
}

async function setMode(env, person, mode = pick(MODES), minutes = pick(MODE_MINUTES)) {
  await rpc(env.url, env.anonKey, person, "set_my_activity_mode", { p_mode: mode, p_minutes: minutes });
  person.mode = mode;
  person.modeUntil = Date.now() + minutes * 60_000;
}

async function beat(env, person) {
  await rpc(env.url, env.anonKey, person, "presence_heartbeat", { p_session_id: person.sessionId });
  person.lastBeat = Date.now();
}

async function publish(env, state, person, body) {
  const id = randomUUID();
  const words = body.trim();
  if (!words || words.length > 1000) throw new Error("Bài viết cần từ 1 đến 1000 ký tự.");
  await rpc(env.url, env.anonKey, person, "post_to_feed", { p_id: id, p_body: words });
  state.posts.unshift({ id, authorId: person.id, body: words });
  if (state.posts.length > 40) state.posts.pop();
  person.lastLine = words;
  person.lastWhere = "Bài";
  note(state, `${person.displayName} đăng: ${words}`);
  return id;
}

async function react(env, state, person, post) {
  const key = `${person.id}:${post.id}`;
  if (state.reacted.has(key) || post.authorId === person.id) return false;
  const reaction = pick(["heart", "laugh", "like", "wow"]);
  await rpc(env.url, env.anonKey, person, "react_to_feed_post", { p_id: post.id, p_reaction: reaction });
  state.reacted.add(key);
  note(state, `${person.displayName} thả ${reaction}`);
  return true;
}

async function comment(env, state, person, post, body = pick(REPLIES)) {
  if (post.authorId === person.id) return false;
  const words = body.trim();
  if (!words || words.length > 500) throw new Error("Bình luận cần từ 1 đến 500 ký tự.");
  await rpc(env.url, env.anonKey, person, "comment_on_feed_post", {
    p_id: randomUUID(), p_post_id: post.id, p_body: words, p_reply_to: null,
  });
  person.lastLine = words;
  person.lastWhere = "Bình luận";
  note(state, `${person.displayName} bình luận: ${words}`);
  return true;
}

async function dm(env, state, from, to, body) {
  const words = body.trim();
  if (!words || words.length > 1000) throw new Error("Tin nhắn cần từ 1 đến 1000 ký tự.");
  if (!from.friends.has(to.id)) throw new Error("Hai người này chưa là bạn.");
  const key = [from.id, to.id].sort().join(":");
  let conversation = state.convos.get(key);
  if (!conversation) {
    conversation = await rpc(env.url, env.anonKey, from, "open_direct_conversation", { p_user_id: to.id });
    state.convos.set(key, conversation);
  }
  await rpc(env.url, env.anonKey, from, "post_message", {
    p_id: randomUUID(), p_conversation_id: conversation, p_body: words,
  });
  from.lastLine = words;
  from.lastWhere = `Nhắn ${to.displayName.split(" ").at(-1)}`;
  note(state, `${from.displayName} nhắn ${to.displayName}: ${words}`);
}

async function sayPublic(env, state, person, body) {
  if (!state.publicId) throw new Error("Chưa có kênh General.");
  const words = body.trim();
  if (!words || words.length > 500) throw new Error("Tin General cần từ 1 đến 500 ký tự.");
  await rpc(env.url, env.anonKey, person, "post_message", {
    p_id: randomUUID(), p_conversation_id: state.publicId, p_body: words,
  });
  state.lastGeneralAt = Date.now();
  person.lastLine = words;
  person.lastWhere = "General";
  state.general.unshift({
    id: randomUUID(), author: person.displayName, username: person.username, body: words,
    at: new Date().toISOString(), avatar: person.avatar, mine: true,
  });
  if (state.general.length > 40) state.general.pop();
  note(state, `${person.displayName} → General: ${words}`);
}

function scripted(kind, person, state) {
  const lastCrowd = state.general.find(row => row.mine && row.username && row.username !== person.username);
  const lastRoom = state.general.find(row => row.username !== person.username);
  const answerRoom = lastRoom && !lastRoom.mine && Math.random() < 0.15;
  const name = (answerRoom ? lastRoom : lastCrowd)?.author.split(" ").at(-1);
  if (kind === "dm") return pick(DMS);
  if (kind === "comment") return pick(REPLIES);
  const line = pick(kind === "feed" ? POSTS : GENERAL);
  if (kind === "general" && name && Math.random() < 0.4) return `${name} ơi, ${line.charAt(0).toLowerCase()}${line.slice(1)}`;
  return line;
}

async function compose(env, state, person, kind) {
  if (!state.brain || !env.aiKey) return scripted(kind, person, state);
  state.aiChain = (state.aiChain ?? Promise.resolve()).then(async () => {
    const wait = 4000 - (Date.now() - (state.lastAiAt ?? 0));
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
    state.lastAiAt = Date.now();
    const recent = state.general.slice(0, 8).map(row => `${row.author}: ${row.body}`).join("\n");
    try {
      return await think(env.aiKey, {
        name: person.displayName,
        bio: person.bio,
        interests: person.interests.join(", "),
        kind,
        recent,
        order: state.order?.left > 0 ? state.order.text : "",
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      note(state, `Não: ${error.message}`);
      return "";
    }
  });
  return (await state.aiChain) || scripted(kind, person, state);
}

async function followOrder(env, state, person) {
  const text = state.order.text.toLowerCase();
  const kind = /bài|feed|đăng/.test(text) && !/general|chat/.test(text) ? "feed" : /nhắn riêng|\bdm\b/.test(text) ? "dm" : "general";
  if (kind === "general" && Date.now() - (state.lastGeneralAt ?? 0) < (env.generalGap ?? 12_000)) return;
  const line = await compose(env, state, person, kind);
  if (kind === "feed") await publish(env, state, person, line);
  else if (kind === "dm") {
    const friend = rosterFriend(state, person);
    if (!friend) return;
    await dm(env, state, person, friend, line);
  } else await sayPublic(env, state, person, line);
  state.order.left -= 1;
  if (state.order.left <= 0) {
    state.order = null;
    note(state, "Hết lượt của mệnh lệnh.");
  }
}

function friendsOf(person, roster, links) {
  const mine = new Set();
  for (const [left, right] of links) {
    const a = roster[left].id;
    const b = roster[right].id;
    if (a === person.id) mine.add(b);
    if (b === person.id) mine.add(a);
  }
  return mine;
}

async function visiblePost(env, state, person) {
  const candidates = state.posts.filter(post => post.authorId !== person.id && person.friends.has(post.authorId) && !state.reacted.has(`${person.id}:${post.id}`));
  return candidates.length ? pick(candidates) : null;
}

async function act(env, state) {
  const online = state.people.filter(person => person.online && person.ready);
  if (!online.length || state.scene) return;
  const person = pick(online);
  try {
    if (state.order?.left > 0) {
      await followOrder(env, state, person);
      return;
    }
    const roll = Math.random();
    const gap = env.generalGap ?? 12_000;
    if (roll < 0.55) {
      if (Date.now() - (state.lastGeneralAt ?? 0) >= gap) {
        await sayPublic(env, state, person, await compose(env, state, person, "general"));
      } else {
        const post = await visiblePost(env, state, person);
        if (post && Math.random() < 0.6) await react(env, state, person, post);
        else if (post) await comment(env, state, person, post, await compose(env, state, person, "comment"));
      }
      return;
    }
    if (roll < 0.55 + (env.postChance ?? 0.12)) {
      await publish(env, state, person, await compose(env, state, person, "feed"));
      return;
    }
    const post = await visiblePost(env, state, person);
    if (!post) return;
    if (roll < 0.85) await react(env, state, person, post);
    else if (roll < 0.94) await comment(env, state, person, post, await compose(env, state, person, "comment"));
    else {
      const friend = rosterFriend(state, person);
      if (friend) await dm(env, state, person, friend, await compose(env, state, person, "dm"));
    }
  } catch (error) {
    note(state, `Lỗi ${person.username}: ${error.message}`);
  }
}

async function playScene(env, state, lines, gapMs) {
  state.scene = true;
  try {
    for (const line of lines) {
      const person = findPerson(state, line.username);
      if (!person?.ready) {
        note(state, `${line.username ?? "?"} chưa đăng nhập, bỏ câu này.`);
        continue;
      }
      await wake(env, person, 10 * 60_000);
      const words = String(line.body ?? "");
      if (line.where === "feed") await publish(env, state, person, words);
      else if (line.where === "dm") {
        const to = findPerson(state, line.to);
        if (!to) throw new Error("Không thấy người nhận.");
        await dm(env, state, person, to, words);
      } else await sayPublic(env, state, person, words);
      await new Promise(resolve => setTimeout(resolve, gapMs));
    }
    note(state, "Xong một cảnh.");
  } catch (error) {
    note(state, `Cảnh dừng: ${error.message}`);
  } finally {
    state.scene = false;
  }
}

function rosterFriend(state, person) {
  const friends = state.people.filter(other => person.friends.has(other.id));
  return friends.length ? pick(friends) : null;
}

async function wake(env, person, pinnedMs = 0) {
  if (!person.ready) return;
  person.online = true;
  if (pinnedMs > 0) person.pinnedUntil = Date.now() + pinnedMs;
  if (!person.mode || person.modeUntil < Date.now()) await setMode(env, person);
  await beat(env, person);
}

function applyTarget(state) {
  const online = () => state.people.filter(person => person.online);
  const now = Date.now();
  while (online().length > state.target) {
    const victim = online().find(person => !person.pinnedUntil || person.pinnedUntil < now) ?? online().at(-1);
    victim.online = false;
  }
}

async function fillTarget(env, state) {
  applyTarget(state);
  const offline = state.people.filter(person => person.ready && !person.online);
  const need = state.target - state.people.filter(person => person.online).length;
  const chosen = offline.sort(() => Math.random() - 0.5).slice(0, Math.max(0, need));
  await pool(chosen, 6, person => wake(env, person));
}

async function tick(env, state) {
  if (state.ticking) return;
  state.ticking = true;
  try {
    state.ticks += 1;
    const now = Date.now();
    if (state.ticks % 5 === 0 && !state.paused) {
      const unpinned = state.people.filter(person => person.online && (!person.pinnedUntil || person.pinnedUntil < now));
      const onlineCount = state.people.filter(person => person.online).length;
      const offline = state.people.filter(person => person.ready && !person.online);
      if (onlineCount > state.target && unpinned.length) unpinned[0].online = false;
      else if (onlineCount >= state.target && unpinned.length && offline.length) {
        pick(unpinned).online = false;
        await wake(env, pick(offline));
      }
    }
    const due = state.people.filter(person => person.online && now - person.lastBeat > (env.beatEvery ?? 20_000)).slice(0, 12);
    await pool(due, 6, person => beat(env, person).catch(error => note(state, `Lỗi ${person.username}: ${error.message}`)));
    if (!state.paused && Math.random() < (env.actChance ?? 0.4)) await act(env, state);
  } finally {
    state.ticking = false;
  }
}

async function refreshBoards(admin, state) {
  if (Date.now() - state.boardsAt < 8000) return;
  const ids = state.people.map(person => person.id);
  const names = new Map(state.people.map(person => [person.id, person.displayName]));
  const posts = await admin.from("feed_posts").select("id, author_id, body, created_at").in("author_id", ids).order("created_at", { ascending: false }).limit(12);
  const messages = await admin.from("messages").select("id, sender_id, body, created_at, conversation_id").in("sender_id", ids).order("created_at", { ascending: false }).limit(40);
  if (!posts.error) {
    state.feed = (posts.data ?? []).map(row => ({
      id: row.id, author: names.get(row.author_id) ?? "Một người", body: row.body, at: row.created_at,
    }));
  }
  if (!messages.error) {
    state.messages = (messages.data ?? []).filter(row => row.body && row.conversation_id !== state.publicId).map(row => ({
      id: row.id, author: names.get(row.sender_id) ?? "Một người", body: row.body, at: row.created_at,
    }));
  }
  if (state.publicId) {
    const general = await admin.from("messages").select("id, sender_id, body, created_at").eq("conversation_id", state.publicId).is("deleted_at", null).order("created_at", { ascending: false }).limit(30);
    if (!general.error) {
      const missing = [...new Set((general.data ?? []).map(row => row.sender_id).filter(id => !names.has(id)))];
      if (missing.length) {
        const profiles = await admin.from("profiles").select("id, display_name").in("id", missing);
        for (const row of profiles.data ?? []) names.set(row.id, row.display_name || "Một người");
      }
      const faces = new Map(state.people.map(person => [person.id, person.avatar]));
      const crowd = new Set(ids);
      state.general = (general.data ?? []).filter(row => row.body).map(row => ({
        id: row.id,
        author: names.get(row.sender_id) ?? "Một người",
        username: state.people.find(person => person.id === row.sender_id)?.username ?? "",
        body: row.body,
        at: row.created_at,
        avatar: faces.get(row.sender_id) ?? "",
        mine: crowd.has(row.sender_id),
      }));
    }
  }
  state.boardsAt = Date.now();
}

function snapshot(state) {
  return {
    product: state.product,
    paused: state.paused,
    target: state.target,
    people: state.people.length,
    ready: state.people.filter(person => person.ready).length,
    online: state.people.filter(person => person.online).length,
    password: state.product ? null : PASSWORD,
    sample: state.people[0]?.email ?? null,
    brain: state.brain,
    hasKey: state.hasKey,
    model: MODEL,
    order: state.order ? { text: state.order.text, left: state.order.left } : null,
    scene: state.scene,
    publicTitle: state.publicTitle,
    log: state.log,
    feed: state.feed,
    messages: state.messages,
    general: state.general,
    roster: state.people.map(person => ({
      username: person.username,
      email: person.email,
      name: person.displayName,
      avatar: person.avatar,
      online: person.online,
      ready: person.ready,
      mode: person.online ? person.mode : null,
      friends: person.friends.size,
      lastLine: person.lastLine ?? "",
      lastWhere: person.lastWhere ?? "",
    })),
  };
}

function page() {
  return `<!doctype html>
<html lang="vi">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Đám đông local</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; font: 15px/1.45 ui-sans-serif, system-ui, sans-serif; background: #f4f0e8; color: #1c1917; }
  header, main { width: min(1240px, calc(100% - 32px)); margin: 0 auto; }
  header { padding: 28px 0 8px; }
  h1 { margin: 0; font-size: 28px; letter-spacing: -0.04em; }
  p { margin: 8px 0 0; color: #57534e; }
  code { font-family: ui-monospace, monospace; font-size: 0.92em; }
  .stats { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
  .stat { background: white; border-radius: 14px; padding: 10px 12px; min-width: 108px; }
  .stat b { display: block; font-size: 20px; letter-spacing: -0.03em; }
  .stat span { color: #78716c; font-size: 12px; }
  .grid { display: grid; gap: 16px; grid-template-columns: 1.3fr 1fr 1fr; margin: 16px 0; }
  .grid.two { grid-template-columns: 1fr 1fr; }
  form, .card { background: white; border-radius: 18px; padding: 16px; box-shadow: 0 1px 0 rgba(28,25,23,.06); }
  h2 { margin: 0 0 12px; font-size: 16px; }
  label { display: grid; gap: 4px; margin-bottom: 10px; font-size: 13px; color: #44403c; }
  input, select, textarea, button { font: inherit; }
  input, select, textarea { width: 100%; box-sizing: border-box; border: 1px solid #d6d3d1; border-radius: 10px; padding: 8px 10px; background: #fff; }
  textarea { min-height: 68px; resize: vertical; }
  button { border: 0; border-radius: 999px; padding: 8px 14px; background: #1c1917; color: white; cursor: pointer; }
  button.ghost { background: #e7e5e4; color: #1c1917; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  table { width: 100%; border-collapse: collapse; background: white; border-radius: 18px; overflow: hidden; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #f5f5f4; font-size: 14px; vertical-align: top; }
  th { font-size: 12px; color: #78716c; font-weight: 600; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 99px; background: #d6d3d1; margin-right: 6px; }
  .dot.on { background: #16a34a; }
  .face { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; margin-right: 8px; vertical-align: middle; background: #e7e5e4; }
  ul { margin: 0; padding: 0; list-style: none; max-height: 420px; overflow: auto; }
  li { padding: 8px 0; border-bottom: 1px solid #f5f5f4; }
  li small { display: block; color: #78716c; }
  li.them { color: #44403c; }
  @media (max-width: 980px) { .grid, .grid.two { grid-template-columns: 1fr; } }
</style>
<header>
  <h1>Đám đông local</h1>
  <p id="lead">Đang nối.</p>
  <p id="order"></p>
</header>
<main>
  <div class="stats" id="stats"></div>
  <div class="row" style="margin-top:12px">
    <button id="pause" type="button">Tạm dừng</button>
    <button id="brain" class="ghost" type="button">Tự nói</button>
    <button id="nudge" class="ghost" type="button">Cho một người hoạt động</button>
    <label style="margin:0">Số người đang mở app <input id="target" type="number" min="0" max="300" value="8" style="width:88px"></label>
  </div>
  <form id="instruct" style="margin-top:16px">
    <h2>Ra lệnh cho cả nhóm</h2>
    <label>Việc cần làm <textarea name="text" required maxlength="400" placeholder="Chào buổi tối trong General, nhắc mai kiểm tra"></textarea></label>
    <div class="row">
      <label style="margin:0">Số lượt <input name="count" type="number" min="1" max="30" value="6" style="width:88px"></label>
      <button type="submit">Giao</button>
    </div>
  </form>
  <div class="grid">
    <div class="card"><h2 id="general-title">General</h2><ul id="general-log"></ul></div>
    <div class="card"><h2>Bảng tin</h2><ul id="feed"></ul></div>
    <div class="card"><h2>Tin riêng trong nhóm</h2><ul id="msgs"></ul></div>
  </div>
  <div class="grid two">
    <form id="general">
      <h2>Nhắn General</h2>
      <label>Người, bỏ trống thì chọn người đang mở app <input name="username" list="names" placeholder="crowd_an01"></label>
      <label>Câu, bỏ trống thì để não viết <textarea name="body" maxlength="500"></textarea></label>
      <button type="submit">Gửi</button>
    </form>
    <form id="post">
      <h2>Đăng bài</h2>
      <label>Người <input name="username" list="names" required placeholder="crowd_an01"></label>
      <label>Nội dung <textarea name="body" required maxlength="1000"></textarea></label>
      <button type="submit">Đăng</button>
    </form>
    <form id="dm">
      <h2>Nhắn riêng</h2>
      <label>Từ <input name="from" list="names" required></label>
      <label>Đến <input name="to" list="names" required></label>
      <label>Nội dung <textarea name="body" required maxlength="1000"></textarea></label>
      <button type="submit">Gửi</button>
    </form>
    <form id="mode">
      <h2>Bật mode</h2>
      <label>Người <input name="username" list="names" required></label>
      <label>Mode <select name="mode"></select></label>
      <label>Phút <select name="minutes"><option>30</option><option>60</option><option selected>120</option><option>240</option><option>480</option></select></label>
      <button type="submit">Bật</button>
    </form>
  </div>
  <div class="card"><h2>Vừa xảy ra</h2><ul id="log"></ul></div>
  <datalist id="names"></datalist>
  <label style="margin:16px 0 8px">Lọc tên <input id="q" placeholder="an, khoa, crowd_"></label>
  <table>
    <thead><tr><th>Tên</th><th>Username</th><th>Nối</th><th>Mode</th><th>Vừa làm</th><th>Bạn</th></tr></thead>
    <tbody id="roster"></tbody>
  </table>
  <p id="error" style="color:#b91c1c"></p>
</main>
<script>
const modes = ${JSON.stringify(MODE_OPTIONS)};
const modeSelect = document.querySelector("#mode select[name=mode]");
for (const mode of modes) {
  const option = document.createElement("option");
  option.value = mode;
  option.textContent = mode;
  modeSelect.append(option);
}
const error = document.querySelector("#error");
async function send(path, body) {
  error.textContent = "";
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) error.textContent = data.error || "Không làm được.";
  await load();
}
document.querySelector("#pause").onclick = async () => {
  const status = await fetch("/api/status").then(response => response.json());
  await send("/api/pause", { paused: !status.paused });
};
document.querySelector("#brain").onclick = async () => {
  const status = await fetch("/api/status").then(response => response.json());
  await send("/api/brain", { on: !status.brain });
};
document.querySelector("#nudge").onclick = () => send("/api/nudge", {});
document.querySelector("#target").onchange = event => send("/api/target", { count: Number(event.target.value) });
document.querySelector("#q").oninput = () => load();
for (const form of document.querySelectorAll("form")) {
  form.onsubmit = async event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(form));
    if (form.id === "mode") body.minutes = Number(body.minutes);
    if (form.id === "instruct") body.count = Number(body.count);
    await send("/api/" + form.id, body);
    if (form.id !== "instruct") form.reset();
  };
}
function clock(at) { return at ? String(at).slice(11, 19) : ""; }
function face(src, name) {
  if (!src) return document.createTextNode("");
  const img = document.createElement("img");
  img.className = "face";
  img.alt = "";
  img.src = src;
  img.title = name || "";
  return img;
}
function item(title, detail, src, mine) {
  const row = document.createElement("li");
  if (mine === false) row.className = "them";
  if (src) row.append(face(src, title));
  row.append(document.createTextNode(title));
  if (detail) {
    const small = document.createElement("small");
    small.textContent = detail;
    row.append(small);
  }
  return row;
}
function stat(value, label) {
  const box = document.createElement("div");
  box.className = "stat";
  const strong = document.createElement("b");
  strong.textContent = value;
  const span = document.createElement("span");
  span.textContent = label;
  box.append(strong, span);
  return box;
}
async function load() {
  const status = await fetch("/api/status").then(response => response.json());
  document.querySelector("h1").textContent = status.product ? "Đám đông trên 9try" : "Đám đông local";
  document.querySelector("#lead").textContent = status.product
    ? "Mọi người trong Gnouht đọc General. Bài viết hiện với bạn bè, gồm tài khoản của bạn. Gợi ý kết bạn không đưa username crowd_."
    : status.online + " người đang mở app, trong số " + status.people + ". Mật khẩu app local: " + status.password + ". Thử " + status.sample + ".";
  document.querySelector("#order").textContent = status.order ? "Đang làm: " + status.order.text + " · còn " + status.order.left + " lượt." : (status.scene ? "Đang chạy một cảnh." : "");
  document.querySelector("#pause").textContent = status.paused ? "Chạy tiếp" : "Tạm dừng";
  document.querySelector("#brain").textContent = status.brain ? "Tắt tự nói" : "Bật tự nói";
  document.querySelector("#general-title").textContent = status.publicTitle || "General";
  const stats = document.querySelector("#stats");
  stats.replaceChildren(
    stat(String(status.online), "đang mở app"),
    stat(status.ready + "/" + status.people, "đã nối"),
    stat(status.brain ? "bật" : "tắt", "tự nói"),
    stat(status.hasKey ? status.model : "kho câu", "não"),
    stat(String((status.general || []).length), "dòng General"),
    stat(String((status.feed || []).length), "bài gần đây"),
  );
  const names = document.querySelector("#names");
  names.replaceChildren();
  const query = document.querySelector("#q").value.trim().toLowerCase();
  const body = document.querySelector("#roster");
  body.replaceChildren();
  for (const person of status.roster) {
    const option = document.createElement("option");
    option.value = person.username;
    names.append(option);
    const hay = (person.name + " " + person.username + " " + person.email).toLowerCase();
    if (query && !hay.includes(query)) continue;
    const row = document.createElement("tr");
    const name = document.createElement("td");
    const dot = document.createElement("span");
    dot.className = person.online ? "dot on" : "dot";
    name.append(dot, face(person.avatar, person.name), document.createTextNode(person.name));
    const username = document.createElement("td");
    username.textContent = person.username;
    const ready = document.createElement("td");
    ready.textContent = person.ready ? "đã vào" : "đang chờ";
    const mode = document.createElement("td");
    mode.textContent = person.mode || "";
    const last = document.createElement("td");
    last.textContent = person.lastWhere ? person.lastWhere + ": " + person.lastLine : "";
    const friends = document.createElement("td");
    friends.textContent = String(person.friends);
    row.append(name, username, ready, mode, last, friends);
    body.append(row);
  }
  const log = document.querySelector("#log");
  log.replaceChildren();
  for (const line of status.log.slice(0, 16)) log.append(item(line.line, clock(line.at)));
  const feed = document.querySelector("#feed");
  feed.replaceChildren();
  for (const post of status.feed) feed.append(item(post.author + ": " + post.body, clock(post.at)));
  const msgs = document.querySelector("#msgs");
  msgs.replaceChildren();
  for (const message of status.messages) msgs.append(item(message.author + ": " + message.body, clock(message.at)));
  const general = document.querySelector("#general-log");
  general.replaceChildren();
  for (const message of status.general || []) general.append(item(message.author + ": " + message.body, clock(message.at), message.avatar, message.mine));
}
load();
setInterval(load, 3000);
</script>
`;
}

function sendJson(res, code, body) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > 100_000) {
        reject(new Error("Nội dung quá dài."));
        req.destroy();
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) { resolve({}); return; }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new Error("JSON không đọc được.")); }
    });
    req.on("error", reject);
  });
}

function findPerson(state, username) {
  const key = String(username ?? "").trim().toLowerCase();
  return state.people.find(person => person.username === key || person.email === key) ?? null;
}

async function handle(env, admin, state, req, res) {
  const path = new URL(req.url, `http://127.0.0.1:${PORT}`).pathname;
  if (req.method === "GET" && path === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(page());
    return;
  }
  if (req.method === "GET" && path === "/api/status") {
    await refreshBoards(admin, state);
    sendJson(res, 200, snapshot(state));
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 404, { error: "Không có đường này." });
    return;
  }
  const body = await readBody(req);
  if (path === "/api/pause") {
    state.paused = Boolean(body.paused);
    note(state, state.paused ? "Tạm dừng hành động tự phát." : "Chạy tiếp hành động tự phát.");
    sendJson(res, 200, { paused: state.paused });
    return;
  }
  if (path === "/api/nudge") {
    await act(env, state);
    sendJson(res, 200, { ok: true });
    return;
  }
  if (path === "/api/target") {
    const count = Number(body.count);
    if (!Number.isInteger(count) || count < 0 || count > state.people.length) {
      sendJson(res, 400, { error: "Số người mở app không hợp lệ." });
      return;
    }
    state.target = count;
    await fillTarget(env, state);
    note(state, `Mục tiêu ${count} người đang mở app.`);
    sendJson(res, 200, { target: count });
    return;
  }
  if (path === "/api/post") {
    const person = findPerson(state, body.username);
    if (!person) { sendJson(res, 400, { error: "Không thấy người này." }); return; }
    if (!person.ready) { sendJson(res, 400, { error: "Tài khoản này chưa đăng nhập xong." }); return; }
    await wake(env, person, 10 * 60_000);
    await publish(env, state, person, String(body.body ?? ""));
    sendJson(res, 200, { ok: true });
    return;
  }
  if (path === "/api/dm") {
    const from = findPerson(state, body.from);
    const to = findPerson(state, body.to);
    if (!from || !to) { sendJson(res, 400, { error: "Không thấy người gửi hoặc người nhận." }); return; }
    if (!from.ready || !to.ready) { sendJson(res, 400, { error: "Một trong hai tài khoản chưa đăng nhập xong." }); return; }
    await wake(env, from, 10 * 60_000);
    await dm(env, state, from, to, String(body.body ?? ""));
    sendJson(res, 200, { ok: true });
    return;
  }
  if (path === "/api/mode") {
    const person = findPerson(state, body.username);
    const mode = String(body.mode ?? "");
    const minutes = Number(body.minutes ?? 120);
    if (!person) { sendJson(res, 400, { error: "Không thấy người này." }); return; }
    if (!person.ready) { sendJson(res, 400, { error: "Tài khoản này chưa đăng nhập xong." }); return; }
    if (!MODE_OPTIONS.includes(mode) || ![30, 60, 120, 240, 480].includes(minutes)) {
      sendJson(res, 400, { error: "Mode hoặc số phút không hợp lệ." });
      return;
    }
    await wake(env, person, 10 * 60_000);
    await setMode(env, person, mode, minutes);
    note(state, `${person.displayName} bật ${mode} trong ${minutes} phút.`);
    sendJson(res, 200, { ok: true });
    return;
  }
  if (path === "/api/brain") {
    state.brain = Boolean(body.on);
    note(state, state.brain ? "Bật tự nói." : "Tắt tự nói. Bảng vẫn gửi được câu chỉ định.");
    sendJson(res, 200, { on: state.brain });
    return;
  }
  if (path === "/api/instruct") {
    const text = String(body.text ?? "").replace(/\s+/g, " ").trim();
    const count = Number(body.count ?? 6);
    if (text.length < 2 || text.length > 400 || !Number.isInteger(count) || count < 1 || count > 30) {
      sendJson(res, 400, { error: "Mệnh lệnh cần từ 2 đến 400 ký tự, số lượt từ 1 đến 30." });
      return;
    }
    state.order = { text, left: count };
    note(state, `Mệnh lệnh, ${count} lượt: ${text}`);
    sendJson(res, 200, { ok: true, left: count });
    return;
  }
  if (path === "/api/general") {
    const person = body.username
      ? findPerson(state, body.username)
      : pick(state.people.filter(item => item.ready && item.online)) ?? state.people.find(item => item.ready);
    if (!person) { sendJson(res, 400, { error: "Không thấy người này." }); return; }
    if (!person.ready) { sendJson(res, 400, { error: "Tài khoản này chưa đăng nhập xong." }); return; }
    await wake(env, person, 10 * 60_000);
    const words = String(body.body ?? "").trim() || await compose(env, state, person, "general");
    await sayPublic(env, state, person, words);
    sendJson(res, 200, { ok: true, username: person.username, body: words });
    return;
  }
  if (path === "/api/scene") {
    if (state.scene) { sendJson(res, 409, { error: "Đang chạy một cảnh." }); return; }
    const lines = Array.isArray(body.lines) ? body.lines.slice(0, 24) : [];
    if (!lines.length || lines.some(line => !line || typeof line.body !== "string" || !line.username)) {
      sendJson(res, 400, { error: "Cảnh cần danh sách câu, mỗi câu có username và body." });
      return;
    }
    const gapMs = Math.min(20_000, Math.max(2_000, Number(body.gapMs ?? 6000) || 6000));
    note(state, `Chạy cảnh ${lines.length} câu.`);
    void playScene(env, state, lines, gapMs);
    sendJson(res, 200, { queued: lines.length });
    return;
  }
  sendJson(res, 404, { error: "Không có đường này." });
}

function cli(args) {
  const npx = join(dirname(process.execPath), "npx");
  return new Promise((resolve, reject) => {
    const child = spawn(existsSync(npx) ? npx : "npx", ["--yes", "supabase@2.120.0", ...args], {
      cwd: root, stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", chunk => { out += chunk; });
    child.stderr.on("data", chunk => { err += chunk; });
    child.once("error", error => reject(error));
    child.once("close", code => (code === 0 ? resolve(out) : reject(new Error(err.trim() || `supabase exited ${code}`))));
  });
}

function productPassword() {
  mkdirSync(crowdDir, { recursive: true });
  const path = join(crowdDir, "product.json");
  if (existsSync(path)) {
    const saved = JSON.parse(readFileSync(path, "utf8")).password;
    if (typeof saved === "string" && saved.length >= 16) return saved;
  }
  const password = randomBytes(18).toString("base64url");
  writeFileSync(path, `${JSON.stringify({ password })}\n`, { mode: 0o600 });
  return password;
}

async function loadProduct() {
  const ref = readFileSync(join(root, "supabase/.temp/project-ref"), "utf8").trim();
  if (!/^[a-z0-9]{20}$/.test(ref)) throw new Error("Chưa link project Supabase.");
  const raw = await cli(["projects", "api-keys", "--project-ref", ref, "--output", "json"]);
  const keys = JSON.parse(raw.slice(raw.indexOf("[")));
  const serviceKey = keys.find(item => item.name === "service_role")?.api_key;
  const anonKey = keys.find(item => item.type === "publishable")?.api_key;
  if (!serviceKey || !anonKey) throw new Error("Không lấy được khóa API của project.");
  return {
    product: true,
    url: `https://${ref}.supabase.co`,
    anonKey,
    serviceKey,
    password: productPassword(),
    emailDomain: "local.test",
    usernamePrefix: "crowd_",
    operatorUsername: "tk1ll3r",
    beatEvery: 45_000,
    tickMs: 15_000,
    actChance: 0.4,
    postChance: 0.08,
    generalGap: 70_000,
    target: 8,
  };
}

function loadAiKey() {
  const fromEnv = process.env.XAI_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const path = join(crowdDir, "ai.env");
  if (!existsSync(path)) return "";
  const line = readFileSync(path, "utf8").split("\n").find(item => item.startsWith("XAI_API_KEY="));
  return line ? line.slice("XAI_API_KEY=".length).trim().replace(/^["']|["']$/g, "") : "";
}

async function hideCrowdUsernames() {
  const file = join(root, "scripts/crowd-hide.sql");
  await cli(["db", "query", "--linked", "--file", file]);
  await cli(["db", "query", "--local", "--file", file]).catch(error => {
    console.error(`Máy local chưa cập nhật luật gợi ý bạn: ${error.message.split("\n")[0]}`);
  });
}

let sessionMemory = {};
let sessionTimer = null;
function rememberSession(email, session) {
  if (!session?.refresh_token) return;
  sessionMemory[email] = { access_token: session.access_token, refresh_token: session.refresh_token };
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => {
    mkdirSync(crowdDir, { recursive: true });
    writeFileSync(join(crowdDir, "sessions.json"), JSON.stringify(sessionMemory), { mode: 0o600 });
  }, 400);
}

const passwordGrants = [];
async function waitForPasswordGrant() {
  for (;;) {
    const now = Date.now();
    const recent = passwordGrants.filter(time => now - time < 5 * 60_000);
    if (recent.length < 24) {
      passwordGrants.push(now);
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 5000));
  }
}

async function openSession(env, person) {
  const client = createClient(env.url, env.anonKey, { auth: { persistSession: false, autoRefreshToken: true } });
  client.auth.onAuthStateChange((_event, session) => { if (session) rememberSession(person.email, session); });
  const stored = sessionMemory[person.email];
  if (stored?.refresh_token) {
    const refreshed = await client.auth.setSession(stored);
    if (!refreshed.error && refreshed.data.session) {
      person.client = client;
      return;
    }
  }
  await waitForPasswordGrant();
  const signed = await client.auth.signInWithPassword({ email: person.email, password: env.password });
  if (signed.error) throw new Error(signed.error.message);
  person.client = client;
  rememberSession(person.email, signed.data.session);
}

async function connectPeople(env, state, list) {
  let connected = state.people.filter(person => person.ready).length;
  for (const person of list) {
    if (person.ready) continue;
    try {
      await openSession(env, person);
      try { await sharePresence(env, person); } catch (error) { note(state, `${person.username}: ${error.message}`); }
      person.ready = true;
      connected += 1;
      if (connected % 10 === 0 || connected === state.people.length) note(state, `Đã nối ${connected}/${state.people.length} tài khoản.`);
    } catch (error) {
      note(state, `${person.username}: ${error.message}`);
      if (/rate/i.test(error.message)) await new Promise(resolve => setTimeout(resolve, 60_000));
    }
  }
}

async function run() {
  const argv = process.argv.slice(2).filter(arg => arg !== "--product");
  const product = process.argv.includes("--product");
  const env = product ? await loadProduct() : {
    ...readEnv(),
    serviceKey: signJwt({ iss: "supabase-demo", role: "service_role", exp: 1983812996 }),
    product: false,
    generalGap: 12_000,
  };
  env.aiKey = loadAiKey();
  const count = wantedCount(argv);
  const roster = people(count, product ? { emailDomain: env.emailDomain, usernamePrefix: env.usernamePrefix } : {});
  const admin = createClient(env.url, env.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const health = await fetch(`${env.url}/auth/v1/health`, { headers: { apikey: env.anonKey } }).catch(() => null);
  if (!health?.ok) {
    console.error(product ? "Không vào được Supabase của 9try." : "Supabase local chưa chạy. Trong thư mục này: npx supabase start");
    process.exit(1);
  }
  if (product) {
    console.log("Đang giấu username crowd_ khỏi gợi ý bạn.");
    await hideCrowdUsernames();
    const sessionPath = join(crowdDir, "sessions.json");
    if (existsSync(sessionPath)) sessionMemory = JSON.parse(readFileSync(sessionPath, "utf8"));
  }
  console.log(`Đang chuẩn bị ${count} tài khoản trên ${env.url}`);
  const seeded = await seed(admin, roster, product ? { product: true, password: env.password, operatorUsername: env.operatorUsername } : {});
  console.log(`Xong ${seeded.created} tài khoản, thêm ${seeded.newFriendships} tình bạn.${seeded.operatorFriends ? ` ${seeded.operatorLabel} là bạn của cả nhóm.` : ""}`);
  if (!product) console.log(`Đăng nhập app bằng ${roster[0].email} / ${PASSWORD}`);
  console.log(env.aiKey ? `Não ${MODEL} bật.` : "Chưa có XAI_API_KEY. Câu tự nói lấy từ kho. Đặt khóa trong .crowd/ai.env rồi chạy lại để tụi nó tự nghĩ.");
  if (argv[0] === "seed") return;

  const links = friendPairs(roster.length);
  const state = {
    product,
    people: roster.map(person => ({
      ...person,
      sessionId: randomUUID(),
      online: false,
      ready: !product,
      mode: null,
      modeUntil: 0,
      lastBeat: 0,
      pinnedUntil: 0,
      lastLine: "",
      lastWhere: "",
      avatar: portrait(Number(person.slot) - 1),
      friends: friendsOf(person, roster, links),
      client: null,
      localJwt: !product,
    })),
    posts: [],
    reacted: new Set(),
    convos: new Map(),
    log: [],
    feed: [],
    messages: [],
    general: [],
    publicId: null,
    publicTitle: "General",
    boardsAt: 0,
    paused: false,
    brain: true,
    hasKey: Boolean(env.aiKey),
    order: null,
    scene: false,
    lastGeneralAt: 0,
    aiChain: Promise.resolve(),
    lastAiAt: 0,
    target: Math.min(env.target ?? 30, roster.length),
    ticks: 0,
    ticking: false,
  };
  const recent = await admin.from("feed_posts").select("id, author_id, body, created_at").in("author_id", roster.map(person => person.id)).order("created_at", { ascending: false }).limit(40);
  if (!recent.error) {
    state.posts = (recent.data ?? []).map(row => ({ id: row.id, authorId: row.author_id, body: row.body ?? "" }));
  }
  const channel = await admin.from("conversations").select("id, title").eq("kind", "public").maybeSingle();
  if (channel.error) throw channel.error;
  state.publicId = channel.data?.id ?? null;
  state.publicTitle = channel.data?.title || "General";
  console.log(state.publicId ? `Kênh ${state.publicTitle} sẵn sàng.` : "Chưa có kênh General.");
  if (product) {
    const first = state.people.slice(0, state.target);
    console.log(`Đang đăng nhập ${first.length} tài khoản trước. Số còn lại vào dần vì Auth giới hạn mật khẩu.`);
    await connectPeople(env, state, first);
    void connectPeople(env, state, state.people);
  } else {
    console.log("Đang bật chia sẻ trạng thái mở app…");
    await pool(state.people, 8, person => sharePresence(env, person).catch(error => note(state, error.message)));
  }
  await fillTarget(env, state);
  note(state, `${state.people.filter(person => person.online).length} người đang mở app.`);

  const server = createServer((req, res) => {
    handle(env, admin, state, req, res).catch(error => {
      if (!res.headersSent) sendJson(res, 500, { error: error.message });
      else res.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PORT, "127.0.0.1", resolve);
  });
  console.log(`Bảng điều khiển: http://127.0.0.1:${PORT}`);
  const timer = setInterval(() => { void tick(env, state); }, env.tickMs ?? TICK_MS);
  await new Promise(resolve => {
    const stop = () => { clearInterval(timer); server.close(); resolve(); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

const calledDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (calledDirectly) {
  run().catch(error => {
    console.error(error.message ?? error);
    process.exit(1);
  });
}
