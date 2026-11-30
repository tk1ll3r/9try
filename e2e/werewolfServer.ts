import { expect, type Page } from "@playwright/test";
import { kha, user } from "./signedIn";

export const lan = "33333333-2222-4222-8222-222222222222";
export const minh = "44444444-2222-4222-8222-222222222222";
export interface Row { [key: string]: any }
export const seat = (id: string, name: string, n: number, extra: Row = {}): Row => ({ user_id: id, name, avatar_url: null, seat: n, alive: true, died_round: null, left: false, role: null, ...extra });
export const fits = (page: Page) => expect.poll(async () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

/**
 * A server that plays one game the way the database would for Vy, who hosts it and is dealt a wolf.
 * The phases follow what the app asks: start → night 1, a bite → day 1, a vote → the end.
 */
export async function gameServer(page: Page) {
  const state = { phase: "lobby" as "lobby" | "night" | "day" | "ended", endsIn: 55, calls: [] as { name: string; body: Row }[], vote: undefined as string | null | undefined, bite: null as string | null, said: [] as Row[] };
  const seats = () => [
    seat(user.id, "Vy", 1, state.phase === "lobby" ? {} : { role: "wolf" }),
    seat(kha, "Kha", 2, state.phase === "ended" ? { role: "villager", alive: false, died_round: 1 } : state.phase === "day" ? { role: "villager", alive: false, died_round: 1 } : {}),
    seat(lan, "Lan", 3, state.phase === "ended" ? { role: "seer", alive: false, died_round: 1 } : {}),
    seat(minh, "Minh", 4, state.phase === "ended" ? { role: "villager" } : {}),
  ];
  const now = new Date();
  const game = (): Row => ({
    id: "g1", title: "Ma sói tối thứ Sáu", code: "MS-K7Q2PX", status: state.phase, round: 1, host_id: user.id, winner: state.phase === "ended" ? "wolves" : null,
    mode: "auto", roles: null, capacity: 16, next_game_id: null, moderator_id: null, moderator_name: null, is_moderator: false, choices: null,
    phase_ends_at: state.phase === "night" || state.phase === "day" ? new Date(Date.now() + state.endsIn * 1000).toISOString() : null, night_seconds: 60, day_seconds: 180, server_now: new Date().toISOString(),
    me: { role: state.phase === "lobby" ? null : "wolf", alive: true, heal_used: false, poison_used: false, last_guarded: null, actions: state.phase === "night" && state.bite ? { bite: state.bite } : state.phase === "day" && state.vote !== undefined ? { vote: state.vote } : {} },
    players: seats(),
    pack: state.phase === "night" ? (state.bite ? [{ user_id: user.id, target_id: state.bite }] : []) : null,
    wolves_done: null, victim: null,
    votes: state.phase === "day" ? [{ voter: lan, target_id: user.id }, ...(state.vote !== undefined ? [{ voter: user.id, target_id: state.vote }] : [])] : null,
    events: [
      { id: 1, round: 0, phase: "lobby", kind: "joined", payload: { user_id: user.id }, at: now.toISOString(), private: false },
      ...(state.phase !== "lobby" ? [{ id: 2, round: 1, phase: "night", kind: "phase", payload: {}, at: now.toISOString(), private: false }] : []),
      ...(state.phase === "day" || state.phase === "ended" ? [{ id: 3, round: 1, phase: "night", kind: "died", payload: { user_id: kha, role: "villager" }, at: now.toISOString(), private: false }] : []),
      ...(state.phase === "ended" ? [{ id: 4, round: 1, phase: "day", kind: "lynched", payload: { user_id: lan, role: "seer", votes: 2 }, at: now.toISOString(), private: false },
        { id: 5, round: 1, phase: "day", kind: "ended", payload: { winner: "wolves" }, at: now.toISOString(), private: false }] : []),
    ],
    messages: state.said,
  });
  await page.route("**/rest/v1/**", route => {
    const request = route.request(); const path = new URL(request.url()).pathname.replace(/^.*\/rest\/v1/, "");
    const body = (request.method() === "POST" ? request.postDataJSON() ?? {} : {}) as Row; const name = path.slice(5);
    if (path === "/profiles") return route.fulfill({ json: { id: user.id, display_name: "Vy", username: "vy", timezone: "UTC", bio: "", birthday: null } });
    if (!path.startsWith("/rpc/")) return route.fulfill({ json: [] });
    if (name.startsWith("werewolf_") && name !== "werewolf_state" && name !== "werewolf_list") state.calls.push({ name, body });
    if (name === "werewolf_list") return route.fulfill({ json: [{ id: "g0", title: "Ván của Lan", status: "lobby", round: 0, host_id: lan, host_name: "Lan", players: 3, joined: false, created_at: now.toISOString(), mode: "moderated", capacity: 6, moderator_name: "Lan" }] });
    if (name === "werewolf_create") return route.fulfill({ json: "g1" });
    if (name === "werewolf_start") state.phase = "night";
    if (name === "werewolf_act" && body.p_kind === "bite") state.bite = body.p_target;
    if (name === "werewolf_act" && body.p_kind === "vote") state.vote = body.p_target;
    if (name === "werewolf_say") state.said.push({ id: body.p_id, sender_id: user.id, sender_name: "Vy", channel: body.p_channel, body: body.p_body, at: new Date().toISOString() });
    if (name === "werewolf_state") return route.fulfill({ json: game() });
    return route.fulfill({ json: null });
  });
  return state;
}
