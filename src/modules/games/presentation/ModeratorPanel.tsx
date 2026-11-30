import {
  Ban, Check, Clock, Crown, Eye, Flame, FlaskConical, Heart, HeartPulse, Megaphone, Minus, Moon,
  Pause, PawPrint, Play, RotateCcw, Shield, ShieldAlert, Skull, Sun, Tag, Trophy, Vote, type LucideIcon,
} from "lucide-react";
import { RoleIcon } from "./RoleIcon";
import { useEffect, useState, type FormEvent } from "react";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { Button } from "../../../kernel/ui/Button";
import { useConfirm } from "../../../kernel/ui/Confirm";
import { isWolf, nightCallScript, nightOrder, roleInfo, sideName, tally, type ActionKind, type GameState, type Player, type Winner } from "../domain/Werewolf";

/** What each night's choice looks like in the call list: the icon of the card that made it. */
const choiceIcons: Record<ActionKind, LucideIcon> = {
  bite: PawPrint, guard: Shield, see: Eye, heal: FlaskConical, poison: Skull, skip_potion: Minus, vote: Vote,
};

type ModTag = "lovers" | "no_vote" | "elder_hit" | "converted";

const modTags = (): { id: ModTag; label: string; icon: LucideIcon }[] => [
  { id: "lovers", label: t("Cặp đôi"), icon: Heart },
  { id: "no_vote", label: t("Mất phiếu"), icon: Ban },
  { id: "elder_hit", label: t("Mất 1 mạng"), icon: ShieldAlert },
  { id: "converted", label: t("Hóa sói"), icon: Flame },
];

const timerChoices = [
  { label: "30s", seconds: 30 },
  { label: "1p", seconds: 60 },
  { label: "2p", seconds: 120 },
  { label: "3p", seconds: 180 },
] as const;

function readTags(gameId: string): Record<string, ModTag[]> {
  try {
    const raw = window.sessionStorage.getItem(`werewolf:mod-tags:${gameId}`);
    return raw ? (JSON.parse(raw) as Record<string, ModTag[]>) : {};
  } catch {
    return {};
  }
}

function formatClock(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
}

/**
 * What the game master sees and does: a local discussion stopwatch, the night's call checklist with scripts
 * and in-app choices, the day's votes, every player with their card, role-status tags, kill/revive actions,
 * quick announcements, phase controls, and ending the game.
 */
export function ModeratorPanel({ state, pending, onModerate }: {
  state: GameState; pending: boolean;
  onModerate(action: "next" | "kill" | "revive" | "announce" | "end", targetId?: string | null, text?: string | null): void;
}) {
  const confirm = useConfirm();
  const [line, setLine] = useState("");
  const [doneSteps, setDoneSteps] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState<"all" | "alive">("all");
  const [tags, setTags] = useState<Record<string, ModTag[]>>(() => readTags(state.id));
  const [taggingPlayer, setTaggingPlayer] = useState<string | null>(null);

  // Local moderator timer for live/voice-call discussion or night calls.
  const [timerPreset, setTimerPreset] = useState(120);
  const [timerLeft, setTimerLeft] = useState(120);
  const [timerRunning, setTimerRunning] = useState(false);

  // Reset night checklist when round or phase changes.
  useEffect(() => { setDoneSteps(new Set()); }, [state.round, state.status]);
  useEffect(() => { setTags(readTags(state.id)); }, [state.id]);

  useEffect(() => {
    if (!timerRunning) return;
    let id: number | null = null;
    const stop = () => { if (id !== null) { window.clearInterval(id); id = null; } };
    const start = () => {
      if (id === null && !document.hidden) {
        id = window.setInterval(() => {
          setTimerLeft(prev => {
            if (prev <= 1) {
              setTimerRunning(false);
              return 0;
            }
            return prev - 1;
          });
        }, 1000);
      }
    };
    const onVis = () => { if (document.hidden) stop(); else start(); };
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => { stop(); document.removeEventListener("visibilitychange", onVis); };
  }, [timerRunning]);

  const byId = new Map(state.players.map(player => [player.userId, player]));
  const name = (id: string | null | undefined) => (id && byId.get(id)?.name) || t("không ai");
  const alive = state.players.filter(player => player.alive);
  const wolves = alive.filter(player => isWolf(player.role)).length;
  const night = state.status === "night";
  const choices = state.choices ?? [];
  const counts = tally(state.votes);
  // The roles in play, in the order they are woken. Cupid only on the first night.
  const called = nightOrder.filter(role => state.players.some(player => player.role === role) && (role !== "cupid" || state.round === 1));
  const shownPlayers = filter === "alive" ? alive : state.players;

  const toggleStep = (role: string) => setDoneSteps(prev => {
    const next = new Set(prev);
    if (next.has(role)) next.delete(role); else next.add(role);
    return next;
  });

  const toggleTag = (userId: string, tag: ModTag) => {
    setTags(prev => {
      const current = prev[userId] ?? [];
      const nextList = current.includes(tag) ? current.filter(item => item !== tag) : [...current, tag];
      const next = { ...prev, [userId]: nextList };
      try { window.sessionStorage.setItem(`werewolf:mod-tags:${state.id}`, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };

  const say = (event: FormEvent) => {
    event.preventDefault();
    if (!line.trim()) return;
    onModerate("announce", null, line.trim());
    setLine("");
  };
  const finish = async (side: Winner) => {
    if (await confirm({ title: t("Kết thúc ván?"), body: side === "none" ? t("Ván dừng lại, không ai thắng. Mọi vai được lật.") : t("{0} thắng. Mọi vai được lật cho cả bàn.", sideName(side)), action: t("Kết thúc"), danger: false })) onModerate("end", null, side);
  };
  const remove = async (player: Player) => {
    if (await confirm({ title: t("Loại {0}?", player.name), body: t("Vai của người này được lật cho mọi người. Có thể cho sống lại nếu nhầm."), action: t("Loại") })) onModerate("kill", player.userId);
  };

  const quickAnnouncements = [
    t("Đêm qua yên bình, không ai chết."),
    t("Mọi người mở mắt nhé!"),
    t("Hết giờ thảo luận, bắt đầu bỏ phiếu!"),
    ...(night && state.victim ? [t("Đêm qua {0} bị cắn.", name(state.victim))] : []),
  ];

  return <section aria-label={t("Bàn của quản trò")} className="werewolf-panel werewolf-master space-y-4">
    <header className="flex flex-wrap items-center gap-2">
      <h2 className="flex flex-1 items-center gap-2 text-lg font-black"><Crown size={19} aria-hidden className="text-[var(--warn)]" /> {t("Bàn của quản trò")}</h2>
      <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-sm font-bold">{t("{0} sói · {1} dân còn sống", wolves, alive.length - wolves)}</span>
    </header>

    {wolves === 0 && <p role="status" className="rounded-xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] p-2.5 text-sm font-bold">{t("Không còn sói nào: dân làng đã thắng.")}</p>}
    {wolves > 0 && wolves >= alive.length - wolves && <p role="status" className="rounded-xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-2.5 text-sm font-bold">{t("Sói đã đông bằng phe dân: sói đã thắng.")}</p>}

    {/* Built-in Moderator Stopwatch / Countdown */}
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
          <Clock size={14} aria-hidden /> {t("Đồng hồ quản trò")}
        </span>
        <span className={`text-xl font-black tabular-nums ${timerLeft <= 10 && timerLeft > 0 ? "text-[var(--danger)]" : ""}`}>
          {formatClock(timerLeft)}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {timerChoices.map(item => (
          <button key={item.label} type="button" aria-pressed={timerPreset === item.seconds}
            onClick={() => { setTimerRunning(false); setTimerPreset(item.seconds); setTimerLeft(item.seconds); }}
            className="werewolf-chip-btn">
            {item.label}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1.5">
          <button type="button" onClick={() => setTimerRunning(r => (timerLeft === 0 ? false : !r))}
            aria-label={timerRunning ? t("Tạm dừng đồng hồ") : t("Chạy đồng hồ")}
            className="werewolf-chip-btn" data-accent>
            {timerRunning ? <><Pause size={14} aria-hidden /> {t("Dừng")}</> : <><Play size={14} aria-hidden /> {t("Chạy")}</>}
          </button>
          <button type="button" onClick={() => { setTimerRunning(false); setTimerLeft(timerPreset); }}
            aria-label={t("Đặt lại đồng hồ")} className="werewolf-chip-btn">
            <RotateCcw size={14} aria-hidden />
          </button>
        </span>
      </div>
    </div>

    {night ? <div>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">{t("Gọi theo thứ tự")}</h3>
        <span className="text-xs font-semibold text-[var(--muted)]">{t("{0}/{1} đã gọi", doneSteps.size, called.length)}</span>
      </div>
      <ol className="mt-2 space-y-2">
        {called.map((role, index) => {
          const holders = state.players.filter(player => player.role === role);
          const info = roleInfo(role);
          const theirs = choices.filter(choice => holders.some(holder => holder.userId === choice.actor));
          const checked = doneSteps.has(role);
          const script = nightCallScript(role);
          return <li key={role} className="werewolf-call" data-dead={holders.every(holder => !holder.alive) || undefined} data-done={checked || undefined}>
            <button type="button" onClick={() => toggleStep(role)} aria-pressed={checked}
              aria-label={checked ? t("Bỏ đánh dấu đã gọi {0}", info.name) : t("Đánh dấu đã gọi {0}", info.name)}
              className="werewolf-call-step-btn">
              {checked ? <Check size={15} strokeWidth={3} aria-hidden /> : index + 1}
            </button>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <RoleIcon role={role} size="sm" />
                <b>{info.name}</b>
                <span className="text-sm">{holders.map(holder => holder.name + (holder.alive ? "" : ` (${t("đã chết")})`)).join(", ")}</span>
              </span>
              {script && !checked && <span className="mt-0.5 block text-xs italic text-[var(--muted)]">“{script}”</span>}
              {theirs.length > 0 && <span className="mt-1 block text-sm font-semibold">{theirs.map((choice, idx) => { const Icon = choiceIcons[choice.kind]; return <span key={idx} className="mr-2 inline-flex items-center gap-1 rounded-lg bg-[var(--surface)] px-2 py-0.5 text-xs"><Icon size={13} aria-hidden /> {name(choice.targetId)}</span>; })}</span>}
              {role === "witch" && holders[0] && <span className="mt-0.5 block text-xs text-[var(--muted)]">{t("Bình cứu: {0} · Bình độc: {1}", holders[0].healUsed ? t("đã dùng") : t("còn"), holders[0].poisonUsed ? t("đã dùng") : t("còn"))}</span>}
              {role === "guard" && holders[0]?.lastGuarded && <span className="mt-0.5 block text-xs text-[var(--muted)]">{t("Đêm trước che {0}", name(holders[0].lastGuarded))}</span>}
            </span>
          </li>;
        })}
      </ol>
      {state.victim && <p className="mt-3 rounded-xl border-2 border-[var(--brand)] bg-[var(--danger-bg)] px-3 py-2 text-sm font-bold">{t("Sói đang chọn cắn: {0}", name(state.victim))}</p>}
    </div> : <div>
      <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">{t("Phiếu trong app")}</h3>
      <p className="mt-1 text-sm">{counts.size === 0 ? t("Chưa ai bỏ phiếu trong app. Đếm tay cũng được.") : [...counts].sort((a, b) => b[1] - a[1]).map(([target, n]) => `${target ? name(target) : t("không ai")}: ${n}`).join(" · ")}</p>
    </div>}

    {/* Player roster with RoleIcon, quick notes/tags, and kill/revive */}
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold uppercase tracking-wide text-[var(--muted)]">{t("Danh sách người chơi")}</h3>
        <div className="flex gap-1.5">
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")} className="werewolf-chip-btn">{t("Tất cả ({0})", state.players.length)}</button>
          <button type="button" aria-pressed={filter === "alive"} onClick={() => setFilter("alive")} className="werewolf-chip-btn">{t("Còn sống ({0})", alive.length)}</button>
        </div>
      </div>
      <ul className="space-y-2">
        {shownPlayers.map(player => {
          const info = player.role ? roleInfo(player.role) : null;
          const playerTags = tags[player.userId] ?? [];
          const openTags = taggingPlayer === player.userId;
          return <li key={player.userId} className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-2">
            <div className="werewolf-master-row" data-alive={player.alive}>
              <Avatar name={player.name} src={player.avatarUrl} className="size-9 shrink-0 bg-[var(--ink)] text-sm font-black text-[var(--paper)]" />
              {player.role && <RoleIcon role={player.role} size="sm" />}
              <span className="min-w-0 flex-1">
                <b className="block truncate">{player.name}</b>
                <span className="block truncate text-xs text-[var(--muted)]">
                  {info ? info.name : ""}{player.alive ? "" : ` · ${player.left ? t("đã bỏ cuộc") : t("đã chết")}`}
                </span>
                {playerTags.length > 0 && <span className="mt-1 flex flex-wrap gap-1">
                  {playerTags.map(tagId => {
                    const meta = modTags().find(m => m.id === tagId);
                    if (!meta) return null;
                    const Icon = meta.icon;
                    return <span key={tagId} className="inline-flex items-center gap-1 rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-bold"><Icon size={11} aria-hidden /> {meta.label}</span>;
                  })}
                </span>}
              </span>
              <button type="button" aria-label={t("Gắn thẻ cho {0}", player.name)} aria-pressed={openTags}
                onClick={() => setTaggingPlayer(openTags ? null : player.userId)} className="werewolf-master-act">
                <Tag size={15} aria-hidden />
              </button>
              {player.alive
                ? <button type="button" disabled={pending} onClick={() => void remove(player)} className="werewolf-master-act" data-tone="danger"><Skull size={15} aria-hidden /> {t("Loại")}</button>
                : !player.left && <button type="button" disabled={pending} onClick={() => onModerate("revive", player.userId)} className="werewolf-master-act"><HeartPulse size={15} aria-hidden /> {t("Cứu")}</button>}
            </div>
            {openTags && <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[var(--border)] pt-2">
              {modTags().map(meta => {
                const Icon = meta.icon;
                const active = playerTags.includes(meta.id);
                return <button key={meta.id} type="button" aria-pressed={active} onClick={() => toggleTag(player.userId, meta.id)} className="werewolf-chip-btn">
                  <Icon size={13} aria-hidden /> {meta.label}
                </button>;
              })}
            </div>}
          </li>;
        })}
      </ul>
    </div>

    {/* Quick 1-tap announcements + custom announcement form */}
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {quickAnnouncements.map(phrase => (
          <button key={phrase} type="button" disabled={pending} onClick={() => onModerate("announce", null, phrase)} className="werewolf-chip-btn">
            <Megaphone size={12} aria-hidden /> {phrase}
          </button>
        ))}
      </div>
      <form onSubmit={say} className="flex items-end gap-2">
        <label className="min-w-0 flex-1 text-sm font-semibold">{t("Nói với cả bàn")}
          <input className="field mt-1 w-full" maxLength={300} value={line} onChange={event => setLine(event.target.value)} placeholder={t("Ví dụ: Đêm qua yên bình")} />
        </label>
        <Button type="submit" variant="ghost" disabled={pending || !line.trim()} aria-label={t("Thông báo")}><Megaphone size={17} /></Button>
      </form>
    </div>

    <div className="flex flex-wrap gap-2">
      <Button className="flex-1" disabled={pending} onClick={() => onModerate("next")}>{night ? <><Sun size={17} /> {t("Trời sáng")}</> : <><Moon size={17} /> {t("Đi ngủ (đêm {0})", state.round + 1)}</>}</Button>
    </div>

    <details className="werewolf-master-end">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-bold"><Trophy size={17} aria-hidden /> {t("Kết thúc ván")}</summary>
      <div className="mt-2 flex flex-wrap gap-2">
        {(["village", "wolves", "lovers", "none"] as const).map(side => <Button key={side} variant="ghost" disabled={pending} onClick={() => void finish(side)}>
          {side === "none" ? t("Dừng, không ai thắng") : t("{0} thắng", sideName(side))}</Button>)}
      </div>
    </details>
  </section>;
}
