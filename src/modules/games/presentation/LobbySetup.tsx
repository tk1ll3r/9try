import { Clock, Crown, Minus, Plus, RotateCcw, ShieldCheck, SlidersHorizontal, Sparkles, UserCog, Wand2 } from "lucide-react";
import { RoleIcon } from "./RoleIcon";
import { useEffect, useState } from "react";
import { t } from "../../../kernel/i18n";
import { Button } from "../../../kernel/ui/Button";
import {
  allRoles, autoRoles, deckProblem, deckSize, fitDeckToCount, maxCards, maxDaySeconds, maxNightSeconds,
  minDaySeconds, minNightSeconds, minPlayers, presetDeck, roleInfo, rolesFor,
  type DeckPreset, type GameMode, type GameState, type Role, type RoleCounts,
} from "../domain/Werewolf";

/** The usual cards for a table of `count`, as counts: a start for the host's own choice. */
function usualCounts(count: number): RoleCounts {
  const counts: RoleCounts = {};
  for (const role of rolesFor(Math.max(count, minPlayers))) counts[role] = (counts[role] ?? 0) + 1;
  return counts;
}

export const modeName = (mode: GameMode) => mode === "moderated" ? t("Người làm quản trò") : t("Máy làm quản trò");

/** The cards of a game in one line: "Ma sói ×2 · Tiên tri ×1 …". */
export function deckLine(counts: RoleCounts): string {
  return allRoles.filter(role => (counts[role] ?? 0) > 0).map(role => `${roleInfo(role).name} ×${counts[role]}`).join(" · ");
}

/** Visual chips showing each active card in a deck. */
export function DeckChips({ counts }: { counts: RoleCounts }) {
  const active = allRoles.filter(role => (counts[role] ?? 0) > 0);
  return <ul className="flex flex-wrap gap-2" aria-label={t("Các vai trong ván")}>
    {active.map(role => {
      const info = roleInfo(role);
      const n = counts[role] ?? 0;
      return <li key={role} className="ww-role-chip" data-side={info.side}>
        <RoleIcon role={role} size="xs" />
        <span>{info.name}</span>
        <span className="ww-role-chip-n">×{n}</span>
      </li>;
    })}
  </ul>;
}

const timerPresets = () => [
  [40, 120, t("Nhanh")],
  [60, 180, t("Vừa")],
  [90, 300, t("Thong thả")],
] as const;

/**
 * How the game is played, set by the host in the lobby: who runs it (a person at the table, or the server),
 * who that person is, which cards and how many of each (which is how many people play), and the clock when
 * the server runs it. Others read the same, without the controls.
 */
export function LobbySetup({ state, me, host, pending, onConfigure, onModerator }: {
  state: GameState; me: string; host: boolean; pending: boolean;
  onConfigure(mode: GameMode, roles: RoleCounts | null, nightSeconds?: number, daySeconds?: number): void;
  onModerator(userId: string | null): void;
}) {
  const seated = state.players.length;
  const [counts, setCounts] = useState<RoleCounts>(() => state.roles ?? usualCounts(seated));
  const [custom, setCustom] = useState(!!state.roles);
  const [customClockOpen, setCustomClockOpen] = useState(false);
  const [changingMode, setChangingMode] = useState(false);
  const [nightDraft, setNightDraft] = useState(state.nightSeconds);
  const [dayDraft, setDayDraft] = useState(state.daySeconds);

  // The server's choice wins once it answers.
  useEffect(() => { if (state.roles) { setCounts(state.roles); setCustom(true); } else setCustom(false); }, [JSON.stringify(state.roles)]);
  useEffect(() => { setNightDraft(state.nightSeconds); setDayDraft(state.daySeconds); }, [state.nightSeconds, state.daySeconds]);

  const shown = custom ? counts : usualCounts(seated);
  const size = deckSize(shown);
  const problem = custom ? deckProblem(counts, state.mode, seated) : null;
  const offered = state.mode === "auto" ? autoRoles : allRoles;
  const changed = JSON.stringify(counts) !== JSON.stringify(state.roles ?? null);
  const clockChanged = nightDraft !== state.nightSeconds || dayDraft !== state.daySeconds;
  const wolfShare = size.total > 0 ? Math.min(1, size.wolves / size.total) : 0;

  const step = (role: Role, by: number) => setCounts(current => ({ ...current, [role]: Math.max(0, Math.min(20, (current[role] ?? 0) + by)) }));
  const applyPreset = (preset: DeckPreset) => setCounts(presetDeck(preset, Math.max(seated, minPlayers), state.mode));

  if (!host) {
    const activeDeck = state.roles ?? usualCounts(seated);
    return <section aria-label={t("Cách chơi ván này")} className="werewolf-panel space-y-3 text-sm leading-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold">
          {state.mode === "moderated"
            ? (state.moderatorName ? t("Quản trò: {0}", state.moderatorName) : t("Chủ phòng chưa chọn quản trò"))
            : t("Đêm {0}s · ngày {1}s", state.nightSeconds, state.daySeconds)}
        </p>
        <span className="rounded-full bg-[var(--soft)] px-2.5 py-0.5 text-xs font-bold">
          {t("{0} sói · {1} dân", deckSize(activeDeck).wolves, deckSize(activeDeck).others)}
        </span>
      </div>
      <DeckChips counts={activeDeck} />
      <p className="sr-only">{state.roles ? deckLine(state.roles) : t("Chia bài theo số người: {0}", deckLine(usualCounts(seated)))}</p>
    </section>;
  }

  return <section aria-label={t("Thiết lập ván")} className="werewolf-panel space-y-5">
    <header className="flex items-center justify-between gap-2">
      <h2 className="text-lg font-black">{t("Thiết lập ván")}</h2>
      <span className="rounded-full bg-[var(--soft)] px-2.5 py-1 text-xs font-bold text-[var(--muted)]">
        {t("{0} sói · {1} dân", size.wolves, size.others)}
      </span>
    </header>

    {/* The way was chosen when the game was opened: it is shown, and changed only on request. */}
    <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-[var(--soft)] p-2.5 pl-3">
      {state.mode === "moderated" ? <UserCog size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}
      <span className="min-w-0 flex-1 text-sm"><span className="text-[var(--muted)]">{t("Cách chơi:")}</span> <b>{modeName(state.mode)}</b></span>
      <button type="button" aria-expanded={changingMode} onClick={() => setChangingMode(open => !open)} className="werewolf-chip-btn">{changingMode ? t("Xong") : t("Đổi")}</button>
    </div>
    {changingMode && <fieldset>
      <legend className="sr-only">{t("Ai làm quản trò?")}</legend>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <button type="button" aria-pressed={state.mode === "moderated"} disabled={pending} onClick={() => onConfigure("moderated", state.roles)} className="werewolf-choice">
          <UserCog size={20} aria-hidden className="shrink-0" />
          <span><b className="block">{t("Một người trong nhóm")}</b><span className="text-xs text-[var(--muted)]">{t("Ngồi cùng nhau hoặc gọi video: app chia bài, quản trò điều khiển.")}</span></span>
        </button>
        <button type="button" aria-pressed={state.mode === "auto"} disabled={pending} onClick={() => onConfigure("auto", state.roles && Object.entries(state.roles).every(([role, n]) => !n || autoRoles.includes(role as Role)) ? state.roles : null)} className="werewolf-choice">
          <ShieldCheck size={20} aria-hidden className="shrink-0" />
          <span><b className="block">{t("Máy chủ (online)")}</b><span className="text-xs text-[var(--muted)]">{t("Máy chủ giữ giờ, phân xử và lật bài. Không cần quản trò.")}</span></span>
        </button>
      </div>
    </fieldset>}

    {state.mode === "moderated" && <fieldset>
      <legend className="text-sm font-semibold">{t("Quản trò")}</legend>
      <p className="mt-1 text-xs text-[var(--muted)]">{t("Quản trò không nhận bài, thấy mọi vai và điều khiển ván.")}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {state.moderatorId && <button type="button" aria-pressed="true" disabled={pending} onClick={() => onModerator(null)} className="werewolf-pick"><Crown size={15} aria-hidden /> {state.moderatorName} · {t("Bỏ chọn")}</button>}
        {state.players.map(player => <button key={player.userId} type="button" aria-pressed="false" disabled={pending} onClick={() => onModerator(player.userId)} className="werewolf-pick">
          {player.userId === me ? t("Tôi làm quản trò") : player.name}
        </button>)}
      </div>
    </fieldset>}

    <fieldset>
      <legend className="text-sm font-semibold">{t("Lá bài")}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" aria-pressed={!custom} disabled={pending} onClick={() => { setCustom(false); if (state.roles) onConfigure(state.mode, null); }} className="werewolf-pick">{t("Chia theo số người")}</button>
        <button type="button" aria-pressed={custom} disabled={pending} onClick={() => { setCustom(true); setCounts(state.roles ?? usualCounts(seated)); }} className="werewolf-pick">{t("Tự chọn từng vai")}</button>
      </div>

      {custom ? <div className="mt-3 space-y-3">
        {/* Quick presets + 1-tap fit to seated players */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-[var(--muted)]"><Sparkles size={13} aria-hidden /> {t("Gợi ý:")}</span>
          <button type="button" disabled={pending} onClick={() => applyPreset("classic")} className="werewolf-chip-btn">{t("Cơ bản")}</button>
          {state.mode === "moderated" && <>
            <button type="button" disabled={pending} onClick={() => applyPreset("dramatic")} className="werewolf-chip-btn">{t("Kịch tính")}</button>
            <button type="button" disabled={pending} onClick={() => applyPreset("chaos")} className="werewolf-chip-btn">{t("Đầy đủ vai")}</button>
          </>}
          {seated >= minPlayers && size.total !== seated && <button type="button" disabled={pending} onClick={() => setCounts(current => fitDeckToCount(current, seated))} className="werewolf-chip-btn" data-accent>
            <Wand2 size={13} aria-hidden /> {t("Khớp {0} người", seated)}
          </button>}
        </div>

        {/* Visual faction balance bar (GPU-composited scaleX) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-[var(--brand-ink)]">{t("Phe Sói: {0}", size.wolves)}</span>
            <span className="text-[var(--info)]">{t("Phe Dân: {0}", size.others)}</span>
          </div>
          <div className="ww-balance" aria-hidden>
            <span className="ww-balance-wolves" style={{ transform: `scaleX(${wolfShare})` }} />
          </div>
        </div>

        <ul className="werewolf-deck">
          {offered.map(role => {
            const info = roleInfo(role);
            const n = counts[role] ?? 0;
            return <li key={role} data-side={info.side} data-active={n > 0 || undefined}>
              <RoleIcon role={role} />
              <span className="min-w-0 flex-1">
                <b className="block">{info.name}</b>
                <span className="block text-xs leading-4 text-[var(--muted)]">{info.power}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                <button type="button" aria-label={t("Bớt một {0}", info.name)} disabled={pending || n === 0} onClick={() => step(role, -1)} className="werewolf-step"><Minus size={16} /></button>
                <output aria-label={t("Số lá {0}", info.name)} className="w-7 text-center text-lg font-black tabular-nums">{n}</output>
                <button type="button" aria-label={t("Thêm một {0}", info.name)} disabled={pending || size.total >= maxCards} onClick={() => step(role, 1)} className="werewolf-step"><Plus size={16} /></button>
              </span>
            </li>;
          })}
        </ul>

        <p className="text-sm font-semibold">{t("{0} lá: {1} sói, {2} phe dân · cần đúng {0} người chơi", size.total, size.wolves, size.others)}</p>
        {problem && <p role="alert" className="rounded-xl bg-[var(--danger-bg)] p-2.5 text-sm font-semibold text-[var(--danger)]">{problem}</p>}
        {changed && <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--warn-bg)] p-3">
          <p className="min-w-0 flex-1 text-sm font-bold">{t("Bộ bài có thay đổi chưa lưu.")}</p>
          <Button variant="ghost" disabled={pending} onClick={() => setCounts(state.roles ?? usualCounts(seated))}><RotateCcw size={15} /> {t("Hoàn tác")}</Button>
          <Button disabled={pending || !!problem} onClick={() => onConfigure(state.mode, counts)}>{t("Lưu lá bài")}</Button>
        </div>}
      </div> : <div className="mt-2.5 space-y-2">
        <p className="text-sm text-[var(--muted)]">{t("Với {0} người: {1}", Math.max(seated, minPlayers), deckLine(shown))}</p>
        <DeckChips counts={shown} />
      </div>}
    </fieldset>

    {state.mode === "auto" && <fieldset>
      <legend className="flex items-center gap-1.5 text-sm font-semibold"><Clock size={15} aria-hidden /> {t("Nhịp chơi")}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {timerPresets().map(([night, day, label]) =>
          <button key={label} type="button" aria-pressed={state.nightSeconds === night && state.daySeconds === day && !customClockOpen} disabled={pending}
            onClick={() => { setCustomClockOpen(false); onConfigure("auto", state.roles, night, day); }} className="werewolf-pick">
            {label} · {t("Đêm {0}s · ngày {1}s", night, day)}
          </button>)}
        <button type="button" aria-pressed={customClockOpen} disabled={pending} onClick={() => setCustomClockOpen(open => !open)} className="werewolf-pick">
          <SlidersHorizontal size={14} aria-hidden /> {t("Tùy chỉnh giờ")}
        </button>
      </div>
      {customClockOpen && <div className="mt-3 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold">{t("Thời gian đêm ({0}–{1}s)", minNightSeconds, maxNightSeconds)}</span>
          <span className="flex items-center gap-1.5">
            <button type="button" aria-label={t("Giảm thời gian đêm")} disabled={pending || nightDraft <= minNightSeconds}
              onClick={() => setNightDraft(v => Math.max(minNightSeconds, v - 10))} className="werewolf-step"><Minus size={16} /></button>
            <output className="w-14 text-center text-base font-black tabular-nums">{nightDraft}s</output>
            <button type="button" aria-label={t("Tăng thời gian đêm")} disabled={pending || nightDraft >= maxNightSeconds}
              onClick={() => setNightDraft(v => Math.min(maxNightSeconds, v + 10))} className="werewolf-step"><Plus size={16} /></button>
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold">{t("Thời gian ngày ({0}–{1}s)", minDaySeconds, maxDaySeconds)}</span>
          <span className="flex items-center gap-1.5">
            <button type="button" aria-label={t("Giảm thời gian ngày")} disabled={pending || dayDraft <= minDaySeconds}
              onClick={() => setDayDraft(v => Math.max(minDaySeconds, v - 15))} className="werewolf-step"><Minus size={16} /></button>
            <output className="w-14 text-center text-base font-black tabular-nums">{dayDraft}s</output>
            <button type="button" aria-label={t("Tăng thời gian ngày")} disabled={pending || dayDraft >= maxDaySeconds}
              onClick={() => setDayDraft(v => Math.min(maxDaySeconds, v + 15))} className="werewolf-step"><Plus size={16} /></button>
          </span>
        </div>
        {clockChanged && <Button disabled={pending} onClick={() => onConfigure("auto", state.roles, nightDraft, dayDraft)}>{t("Áp dụng giờ")}</Button>}
      </div>}
    </fieldset>}
  </section>;
}

/** Why the host cannot start yet, or null when they can. */
export function startProblem(state: GameState): string | null {
  const seated = state.players.length;
  if (state.mode === "moderated" && !state.moderatorId) return t("Chọn một người làm quản trò.");
  if (seated < minPlayers) return t("Cần ít nhất 4 người chơi.");
  if (state.roles && seated !== deckSize(state.roles).total) return t("Đang có {0} người cho {1} lá bài.", seated, deckSize(state.roles).total);
  return null;
}
