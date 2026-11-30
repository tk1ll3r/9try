// Players for trying Ma sói alone on the local stack: bot accounts join a game and play their turns.
//
//   npm run werewolf:bots -- MS-K7Q2PX               joins three bots to the room with that code
//   npm run werewolf:bots -- MS-K7Q2PX --bots 6      six bots (1 to 11): enough to be the game master
//   npm run werewolf:bots -- <game-id>               by the game's id
//   npm run werewolf:bots                            joins the newest game that is waiting for players
//
// Local only: it refuses any Supabase that is not on this machine. The bots are made with the local stack's
// default service key (the same JWT secret every `supabase start` uses) and a password of their own.
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const env = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")
  .map(line => line.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map(match => [match[1], match[2].trim()]));
const url = env.VITE_SUPABASE_URL ?? "http://127.0.0.1:54321";
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname)) { console.error("Refusing: the bots are for the local stack only."); process.exit(2); }
const anonKey = env.VITE_SUPABASE_PUBLISHABLE_KEY;

const b64 = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const unsigned = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ iss: "supabase-demo", role: "service_role", exp: 1983812996 })}`;
const serviceKey = `${unsigned}.${createHmac("sha256", "super-secret-jwt-token-with-at-least-32-characters-long").update(unsigned).digest("base64url")}`;
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const password = "WerewolfBot!2026";
const roster = [["an", "Bot An"], ["binh", "Bot Bình"], ["chi", "Bot Chi"], ["dung", "Bot Dũng"], ["giang", "Bot Giang"], ["ha", "Bot Hà"],
  ["khoa", "Bot Khoa"], ["linh", "Bot Linh"], ["minh", "Bot Minh"], ["nam", "Bot Nam"], ["oanh", "Bot Oanh"]];
const args = process.argv.slice(2);
const countAt = args.indexOf("--bots");
const count = countAt >= 0 ? Number(args[countAt + 1]) : 3;
if (!Number.isInteger(count) || count < 1 || count > roster.length) { console.error(`--bots takes 1 to ${roster.length}.`); process.exit(2); }
const target = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--bots");
const bots = roster.slice(0, count).map(([slug, name]) => [`bot-${slug}@local.test`, name]);
const lines = ["Tôi là dân lành mà!", "Đêm qua tôi ngủ say lắm.", "Ai im lặng nhất là đáng ngờ nhất.", "Tôi nghi người số 1.", "Bỏ phiếu cẩn thận nhé mọi người."];
const pick = items => items[Math.floor(Math.random() * items.length)];

async function account(email, name) {
  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  let user = list.users.find(item => item.email === email);
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: name } });
    if (error) throw error;
    user = data.user;
  }
  await admin.from("profiles").update({ display_name: name, username: email.split("@")[0].replace("-", "_") }).eq("id", user.id);
  const client = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: true } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return { id: user.id, name, client };
}

const players = await Promise.all(bots.map(([email, name]) => account(email, name)));
const rpc = async (bot, name, args) => { const { data, error } = await bot.client.rpc(name, args); if (error) throw error; return data; };

let gameId = target;
// A room code ("MS-K7Q2PX", any case, with or without the dash) is looked up like the app does.
if (gameId && !/^[0-9a-f-]{36}$/i.test(gameId)) {
  const [room] = await rpc(players[0], "find_board_game", { p_code: gameId });
  gameId = room.id;
}
if (!gameId) {
  const open = (await rpc(players[0], "werewolf_list", {})).filter(game => game.status === "lobby");
  if (!open.length) { console.error("No game is waiting. Open one in the app (Menu → Ma sói), then run this again."); process.exit(1); }
  gameId = open[0].id;
}
for (const bot of players) await rpc(bot, "werewolf_join", { p_game: gameId });
console.log(`The bots joined ${gameId}: ${players.map(bot => bot.name).join(", ")}. Start the game in the app.`);

/** One turn of a bot: whatever its role asks, chosen at random among the allowed people. */
async function play(bot) {
  const state = await rpc(bot, "werewolf_state", { p_game: gameId });
  if (state.status === "ended") return state;
  const me = state.me;
  if (!me?.alive || (state.status !== "night" && state.status !== "day")) return state;
  const alive = state.players.filter(player => player.alive);
  const others = alive.filter(player => player.user_id !== bot.id);
  const done = me.actions ?? {};
  const act = (kind, target) => rpc(bot, "werewolf_act", { p_game: gameId, p_kind: kind, p_target: target }).catch(() => undefined);
  if (state.status === "day") {
    if (!("vote" in done) && Math.random() < 0.5) {
      if (Math.random() < 0.3) await rpc(bot, "werewolf_say", { p_id: randomUUID(), p_game: gameId, p_channel: "village", p_body: pick(lines) }).catch(() => undefined);
      await act("vote", Math.random() < 0.15 ? null : pick(others).user_id);
    }
  } else if ((me.role === "wolf" || me.role === "alpha_wolf") && !("bite" in done)) {
    const prey = alive.filter(player => player.role !== "wolf" && player.role !== "alpha_wolf");
    if (prey.length) await act("bite", pick(prey).user_id);
  } else if (me.role === "guard" && !("guard" in done)) {
    await act("guard", pick(alive.filter(player => player.user_id !== me.last_guarded)).user_id);
  } else if (me.role === "seer" && !("see" in done)) {
    await act("see", pick(others).user_id);
  } else if (me.role === "witch" && !("heal" in done || "poison" in done || "skip_potion" in done) && state.wolves_done) {
    if (state.victim && !me.heal_used && Math.random() < 0.5) await act("heal", state.victim);
    else if (!me.poison_used && Math.random() < 0.2) await act("poison", pick(others).user_id);
    else await act("skip_potion", null);
  }
  // When the time is up, move on (the server checks the clock itself; a game with a game master waits for them).
  if (state.phase_ends_at && Date.parse(state.phase_ends_at) <= Date.parse(state.server_now)) await rpc(bot, "werewolf_tick", { p_game: gameId, p_force: false }).catch(() => undefined);
  return state;
}

let last = "";
for (;;) {
  let state;
  for (const bot of players) state = await play(bot).catch(error => { console.error(bot.name, error.message); return state; });
  const now = state ? `${state.status} ${state.round}` : "";
  if (now !== last) { console.log(`→ ${now}`); last = now; }
  if (state?.status === "ended") { console.log(`The game ended: ${state.winner === "wolves" ? "the wolves" : "the village"} won.`); break; }
  await new Promise(resolve => setTimeout(resolve, 2500));
}
