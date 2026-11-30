import { BookOpen } from "lucide-react";
import { memo, useId, useMemo, useState, type RefObject } from "react";
import { t } from "../../../kernel/i18n";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { arrangeSanctuarySeats, seatSeconds, seatTierOf, sutraById, type SanctuarySeat, type SeatTier } from "../domain/Chanting";
import { clock, levels, meditationName } from "../domain/Meditation";
import { Halo } from "./Halo";
import "./meditation.css";
import { LevelChip, RankAvatar } from "./rank";
import { MokugyoMark } from "./SanctuarySeating";

const tierLabels: Record<SeatTier, { title: string; ranks: string; daisCls: string }> = {
  elder: { title: t("Pháp tòa Tôn túc"), ranks: t("Hòa thượng · Thượng tọa · Đại đức"), daisCls: "sanctuary-dais-elder" },
  ordained: { title: t("Hàng Tăng chúng"), ranks: t("Tỳ kheo · Sa di"), daisCls: "sanctuary-dais-ordained" },
  lay: { title: t("Hàng Phật tử & Cư sĩ"), ranks: t("Cư sĩ · Phật tử · Thiện tín · Sơ tâm"), daisCls: "sanctuary-dais-lay" },
};

const robeColors: Record<SeatTier, { main: string; fold: string; trim: string; cushion: string; cushionEdge: string }> = {
  elder: { main: "#b45309", fold: "#78350f", trim: "#fde047", cushion: "#eab308", cushionEdge: "#fef08a" },
  ordained: { main: "#c2410c", fold: "#7c2d12", trim: "#fdba74", cushion: "#d97706", cushionEdge: "#fde68a" },
  lay: { main: "#475569", fold: "#334155", trim: "#cbd5e1", cushion: "#64748b", cushionEdge: "#cbd5e1" },
};

export interface SanctuaryHallSceneProps {
  seats: readonly SanctuarySeat[];
  glow: number;
  sittingCount: number;
  now: number;
  skew: number;
  /** Optional ref & live flag for breathing halo in silent meditation mode. */
  haloRef?: RefObject<SVGSVGElement | null>;
  liveHalo?: boolean;
  /** Compact fits cleanly above the scripture reader & wooden fish on 390px mobile screens. */
  compact?: boolean;
  /** Accessible region name (defaults to "Cùng thiền" inside SessionPage). */
  regionLabel?: string;
}

/**
 * Illustrated 2.5D Vector SVG Temple Sanctuary (Chánh điện đồ họa):
 * Renders swooping temple eaves, lacquered wooden pillars, glowing hanging lanterns,
 * incense wisp, the radiant Buddha Halo altar, and 3 perspective-stepped tiers of seated
 * monks/practitioners dressed in rank-colored robes sitting on lotus cushions.
 */
export const SanctuaryHallScene = memo(function SanctuaryHallScene({
  seats,
  glow,
  sittingCount,
  now,
  skew,
  haloRef,
  liveHalo = false,
  compact = false,
  regionLabel,
}: SanctuaryHallSceneProps) {
  const [selected, setSelected] = useState<SanctuarySeat | null>(null);
  const arranged = useMemo(() => arrangeSanctuarySeats(seats), [seats]);

  return <section aria-label={regionLabel ?? t("Chánh điện đồ họa")}
    className={`sanctuary-scene ${compact ? "px-2.5 pb-2.5 pt-2 sm:px-4 sm:pb-3.5" : "px-3.5 pb-4 pt-3 sm:px-5 sm:pb-5"}`}>
    {/* Architectural 2.5D Temple Backdrop SVG */}
    <TempleArchitectureSvg compact={compact} />

    {/* Altar: Radiant Buddha Halo + Incense */}
    <div className="relative z-[1] flex flex-col items-center">
      <Halo
        ref={haloRef}
        live={liveHalo}
        glow={glow}
        label={t("Hào quang · {0} người đang thiền", sittingCount)}
        className={compact ? "h-24 w-24 sm:h-28 sm:w-28" : "h-36 w-36 sm:h-44 sm:w-44"}
      />
      {/* Subtle bronze incense burner right in front of the lotus altar */}
      <svg viewBox="0 0 80 28" className={`${compact ? "-mt-2 h-5 w-16" : "-mt-2.5 h-6 w-20"} overflow-visible`} aria-hidden>
        <path d="M36 10 C34 4 38 1 36 -5" fill="none" stroke="#fef3c7" strokeOpacity="0.45" strokeWidth="1.2" strokeLinecap="round" className="incense-wisp" />
        <path d="M44 10 C46 5 42 1 44 -4" fill="none" stroke="#fef3c7" strokeOpacity="0.32" strokeWidth="1.1" strokeLinecap="round" className="incense-wisp" style={{ animationDelay: "1.4s" }} />
        <path d="M27 13 H53 L49 22 C46 25 34 25 31 22 Z" fill="#92400e" stroke="#fbbf24" strokeOpacity="0.6" strokeWidth="1" />
        <ellipse cx="40" cy="13" rx="13" ry="2.6" fill="#d97706" stroke="#fde68a" strokeOpacity="0.7" strokeWidth="0.8" />
        <line x1="37" y1="12" x2="36" y2="6" stroke="#fca5a5" strokeWidth="1" />
        <line x1="40" y1="12" x2="40" y2="5" stroke="#fca5a5" strokeWidth="1" />
        <line x1="43" y1="12" x2="44" y2="6" stroke="#fca5a5" strokeWidth="1" />
      </svg>
    </div>

    {/* 3 Perspective-Stepped Sanctuary Tiers with Seated Monks */}
    <div className={`relative z-[1] mt-1 flex flex-col items-center ${compact ? "gap-1.5" : "gap-2.5"}`}>
      <SanctuaryDaisRow tier="elder" seats={arranged.elder} widthClass="w-full sm:max-w-[84%]" compact={compact} now={now} skew={skew} onSelect={setSelected} />
      <SanctuaryDaisRow tier="ordained" seats={arranged.ordained} widthClass="w-full sm:max-w-[92%]" compact={compact} now={now} skew={skew} onSelect={setSelected} />
      <SanctuaryDaisRow tier="lay" seats={arranged.lay} widthClass="w-full" compact={compact} now={now} skew={skew} onSelect={setSelected} />
    </div>

    {selected && <HallSeatDetailDialog seat={selected} now={now} skew={skew} onClose={() => setSelected(null)} />}
  </section>;
});

function SanctuaryDaisRow({ tier, seats, widthClass, compact, now, skew, onSelect }: {
  tier: SeatTier;
  seats: readonly SanctuarySeat[];
  widthClass: string;
  compact: boolean;
  now: number;
  skew: number;
  onSelect: (seat: SanctuarySeat) => void;
}) {
  const meta = tierLabels[tier];
  const maxShown = compact ? 5 : 10;
  const visible = seats.slice(0, maxShown);
  const overflow = seats.length - visible.length;

  return <div className={`sanctuary-dais ${meta.daisCls} ${widthClass}`}>
    <div className="mb-1 flex items-center justify-between gap-2 px-1">
      <span className="text-xs font-bold tracking-wide text-amber-100/95">{meta.title}</span>
      {!compact && <span className="hidden text-xs text-amber-100/80 sm:inline">{meta.ranks}</span>}
    </div>

    {visible.length > 0 ? <ul className="flex flex-wrap items-end justify-center gap-1.5 sm:gap-2.5">
      {visible.map(seat => <li key={seat.userId}>
        <SeatedMonkFigure seat={seat} tier={tier} compact={compact} now={now} skew={skew} onSelect={onSelect} />
      </li>)}
      {overflow > 0 && <li className="grid size-11 place-items-center rounded-full bg-white/10 text-xs font-bold text-amber-100">+{overflow}</li>}
    </ul> : <div className="flex items-center justify-center gap-4 py-1 opacity-55" aria-hidden>
      <EmptyCushionSvg tier={tier} />
      {tier !== "elder" && <EmptyCushionSvg tier={tier} />}
    </div>}
  </div>;
}

/** Stylized seated practitioner / monk figure on a lotus cushion with robe colored by rank tier. */
const SeatedMonkFigure = memo(function SeatedMonkFigure({ seat, tier, compact, now, skew, onSelect }: {
  seat: SanctuarySeat;
  tier: SeatTier;
  compact: boolean;
  now: number;
  skew: number;
  onSelect: (seat: SanctuarySeat) => void;
}) {
  const palette = robeColors[tier];
  const active = seat.activity === "chant" || seat.activity === "sit";
  const display = seat.dharmaName ?? seat.name;
  const seconds = seatSeconds(seat, now, skew);
  const statusText = seat.activity === "chant"
    ? (seat.beads > 0 ? t("{0} biến", seat.beads) : t("Tụng kinh"))
    : seat.activity === "sit"
      ? clock(seconds)
      : seat.activity === "paused"
        ? t("tạm dừng")
        : t("Online");

  return <button type="button" onClick={() => onSelect(seat)}
    className="monk-seat-btn"
    aria-label={`${meditationName(seat)} · ${statusText}`}>
    {/* Seated Monk Figure: Aura + Avatar head + Meditating Robe SVG + Cushion */}
    <span className={`relative flex flex-col items-center ${seat.activity === "paused" ? "opacity-65" : seat.activity === "online" ? "opacity-85" : ""}`}>
      {active && <span className="monk-chant-aura pointer-events-none absolute -inset-2 rounded-full" aria-hidden />}

      {/* Avatar perched as monk's head */}
      <span className="relative z-[2]">
        <RankAvatar name={seat.name} src={seat.avatarUrl} level={seat.level} className={compact ? "size-8" : tier === "elder" ? "size-11" : "size-10"} />
        {seat.activity === "chant" && <span className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full border border-[#1d0e16] bg-amber-400 text-[#1f1524]" aria-hidden>
          <MokugyoMark className="size-2.5" />
        </span>}
        {seat.activity === "sit" && <span className="absolute -bottom-0.5 -right-0.5 grid size-3.5 place-items-center rounded-full bg-[#1d0e16]" aria-hidden>
          <span className="live-dot block !h-2 !w-2" />
        </span>}
        {seat.activity === "online" && <span className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border border-[#1d0e16] bg-emerald-400" aria-hidden />}
      </span>

      {/* Stylized seated robe + folded meditation posture + lotus cushion */}
      <svg viewBox="0 0 64 34" className={`relative z-[1] -mt-1.5 ${compact ? "h-6 w-12" : "h-8 w-16"}`} aria-hidden>
        {/* Lotus cushion (bồ đoàn) */}
        <ellipse cx="32" cy="28" rx="27" ry="5.5" fill={palette.cushion} fillOpacity="0.45" stroke={palette.cushionEdge} strokeOpacity="0.7" strokeWidth="1" />
        {/* Meditating robe torso & crossed knees */}
        <path d="M11 26 C13 18 19 14 24 12 L26 6 H38 L40 12 C45 14 51 18 53 26 C46 29 18 29 11 26 Z" fill={palette.main} stroke={palette.trim} strokeOpacity="0.5" strokeWidth="0.9" />
        {/* Diagonal monastic sash / kasaya fold */}
        <path d="M24 8 C29 14 36 18 46 24" fill="none" stroke={palette.trim} strokeOpacity="0.65" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M21 15 C25 18 27 22 25 26" fill="none" stroke={palette.fold} strokeOpacity="0.75" strokeWidth="1.2" strokeLinecap="round" />
        {/* Hands gently joined in prayer/meditation mudra */}
        <ellipse cx="32" cy="21" rx="5.5" ry="2.6" fill="#fef3c7" fillOpacity="0.72" />
      </svg>
    </span>

    <span className="w-full truncate text-xs font-bold leading-tight text-amber-50">
      {display}
    </span>
    <span className="flex w-full items-center justify-center gap-1 truncate text-xs leading-tight text-amber-100/80">
      {seat.isMe && <span className="font-bold text-amber-300">{t("Bạn")} ·</span>}
      <span className="tabular-nums">{statusText}</span>
    </span>
  </button>;
});

function EmptyCushionSvg({ tier }: { tier: SeatTier }) {
  const palette = robeColors[tier];
  return <svg viewBox="0 0 56 16" className="h-3.5 w-12" aria-hidden>
    <ellipse cx="28" cy="10" rx="22" ry="4.5" fill={palette.cushion} fillOpacity="0.22" stroke={palette.cushionEdge} strokeOpacity="0.38" strokeDasharray="3 3" strokeWidth="1" />
  </svg>;
}

const TempleArchitectureSvg = memo(function TempleArchitectureSvg({ compact }: { compact: boolean }) {
  const uid = useId();
  const pillarId = `${uid}-pillar`;
  const eaveId = `${uid}-eave`;
  return <>
    <svg viewBox="0 0 640 360" preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <linearGradient id={pillarId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#451212" />
          <stop offset="45%" stopColor="#7f1d1d" />
          <stop offset="100%" stopColor="#2a0a0a" />
        </linearGradient>
        <linearGradient id={eaveId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#78350f" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#451a03" stopOpacity="0.32" />
        </linearGradient>
      </defs>

      {/* Subtle converging sanctuary floor perspective */}
      <path d="M120 120 L20 360 M520 120 L620 360" stroke="#fbbf24" strokeOpacity="0.09" strokeWidth="1.2" />

      {/* Sweeping temple eaves & carved beam along the top */}
      <path d="M0 0 H640 V28 C540 16 440 14 320 14 C200 14 100 16 0 28 Z" fill={`url(#${eaveId})`} />
      <path d="M0 28 C100 16 200 14 320 14 C440 14 540 16 640 28" fill="none" stroke="#fbbf24" strokeOpacity="0.38" strokeWidth="1.6" />
      <path d="M6 34 C22 28 38 18 52 12" fill="none" stroke="#fcd34d" strokeOpacity="0.45" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M634 34 C618 28 602 18 588 12" fill="none" stroke="#fcd34d" strokeOpacity="0.45" strokeWidth="1.5" strokeLinecap="round" />

      {/* Left & right lacquered wooden temple pillars */}
      <rect x="0" y="0" width={compact ? "14" : "20"} height="360" fill={`url(#${pillarId})`} opacity="0.72" />
      <rect x={compact ? "626" : "620"} y="0" width={compact ? "14" : "20"} height="360" fill={`url(#${pillarId})`} opacity="0.72" />
      <line x1={compact ? "14" : "20"} y1="0" x2={compact ? "14" : "20"} y2="360" stroke="#fbbf24" strokeOpacity="0.22" strokeWidth="1" />
      <line x1={compact ? "626" : "620"} y1="0" x2={compact ? "626" : "620"} y2="360" stroke="#fbbf24" strokeOpacity="0.22" strokeWidth="1" />
    </svg>

    {/* Proportion-locked hanging temple lanterns (never stretched on narrow phones) */}
    <LanternSvg side="left" compact={compact} />
    <LanternSvg side="right" compact={compact} />
  </>;
});

function LanternSvg({ side, compact }: { side: "left" | "right"; compact: boolean }) {
  const uid = useId();
  const gradId = `${uid}-${side}`;
  return <svg viewBox="0 0 64 96" aria-hidden
    className={`pointer-events-none absolute top-2 ${side === "left" ? "left-3 sm:left-6" : "right-3 sm:right-6"} ${compact ? "h-16 w-11 sm:h-20 sm:w-14" : "h-20 w-14 sm:h-24 sm:w-16"} overflow-visible`}>
    <defs>
      <radialGradient id={gradId}>
        <stop offset="0%" stopColor="#fde047" stopOpacity="0.6" />
        <stop offset="55%" stopColor="#f59e0b" stopOpacity="0.2" />
        <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
      </radialGradient>
    </defs>
    <g transform="translate(32 4)">
      <g className="temple-lantern" style={side === "right" ? { animationDelay: "1.6s" } : undefined}>
        <circle cx="0" cy="40" r="30" fill={`url(#${gradId})`} />
        <line x1="0" y1="0" x2="0" y2="20" stroke="#fde68a" strokeOpacity="0.72" strokeWidth="1.4" />
        <rect x="-6" y="18" width="12" height="4" rx="2" fill="#d97706" />
        <rect x="-13" y="22" width="26" height="34" rx="12" fill="#b91c1c" stroke="#fcd34d" strokeWidth="1.3" />
        <ellipse cx="0" cy="39" rx="6" ry="16" fill="none" stroke="#fde047" strokeOpacity="0.45" strokeWidth="1" />
        <rect x="-6" y="55" width="12" height="4" rx="2" fill="#d97706" />
        <line x1="0" y1="59" x2="0" y2="74" stroke="#f59e0b" strokeWidth="1.8" strokeLinecap="round" />
      </g>
    </g>
  </svg>;
}

function HallSeatDetailDialog({ seat, now, skew, onClose }: {
  seat: SanctuarySeat; now: number; skew: number; onClose: () => void;
}) {
  const tier = seatTierOf(seat.level);
  const sutra = seat.sutra ? sutraById(seat.sutra) : null;
  const seconds = seatSeconds(seat, now, skew);
  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} size="sm"
    title={meditationName(seat)}
    description={tierLabels[tier].title}>
    <div className="flex flex-col items-center gap-3 text-center">
      <RankAvatar name={seat.name} src={seat.avatarUrl} level={seat.level} className="size-16" />
      <div className="flex flex-wrap items-center justify-center gap-2">
        <LevelChip level={seat.level} />
        {seat.level === 0 && <span className="rounded-full bg-[var(--soft)] px-2.5 py-0.5 text-xs font-bold text-[var(--muted)]">{t("Sơ học")}</span>}
        {seat.dharmaName && <span className="text-xs text-[var(--muted)]">{seat.name}</span>}
      </div>
      <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3.5 text-sm">
        {seat.activity === "chant" && <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
            <BookOpen size={16} aria-hidden /> {sutra ? sutra.title : t("Đang tụng kinh")}
          </p>
          <p className="text-xs tabular-nums text-[var(--muted)]">
            {t("Đã hành trì {0}", clock(seconds))}{seat.beads > 0 ? ` · ${t("{0} biến", seat.beads)}` : ""}
          </p>
        </div>}
        {seat.activity === "sit" && <p className="font-semibold tabular-nums">{t("Đang ngồi thiền · {0}", clock(seconds))}</p>}
        {seat.activity === "paused" && <p className="font-semibold tabular-nums text-[var(--muted)]">{t("Phiên đang tạm dừng · {0}", clock(seconds))}</p>}
        {seat.activity === "online" && <p className="inline-flex items-center gap-2 font-semibold text-[var(--ok)]">
          <span className="size-2 rounded-full bg-emerald-400" aria-hidden /> {t("Đang trực tuyến")}
        </p>}
      </div>
      {seat.level > 0 && <p className="text-xs text-[var(--muted)]">{levels[seat.level].line}</p>}
    </div>
  </DialogPanel>;
}
