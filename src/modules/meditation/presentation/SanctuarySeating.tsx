import { BookOpen } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { arrangeSanctuarySeats, seatSeconds, seatTierOf, sutraById, type SanctuarySeat, type SeatTier } from "../domain/Chanting";
import { clock, levels, meditationName } from "../domain/Meditation";
import "./meditation.css";
import { LevelChip, RankAvatar } from "./rank";

/** Small bespoke wooden-fish (mõ gỗ) vector mark for active chanters. */
export function MokugyoMark({ className = "size-3.5" }: { className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    <path d="M5.5 13.5C5.5 8.8 8.7 5.5 12.8 5.5C16.8 5.5 19.5 8.6 19.5 12.8C19.5 16.6 16.5 19 12.4 19C8.2 19 5.5 16.8 5.5 13.5Z" />
    <path d="M10.5 13.2H18.8" />
    <circle cx="9.8" cy="13.2" r="1.1" fill="currentColor" stroke="none" />
  </svg>;
}

const tierMeta: Record<SeatTier, { title: string; subtitle: string; empty: string; cls: string }> = {
  elder: {
    title: t("Pháp tòa Tôn túc"),
    subtitle: t("Hòa thượng · Thượng tọa · Đại đức"),
    empty: t("Pháp tòa đang thanh tịnh"),
    cls: "sanctuary-tier-elder",
  },
  ordained: {
    title: t("Hàng Tăng chúng"),
    subtitle: t("Tỳ kheo · Sa di"),
    empty: t("Hàng Tăng chúng đang trống"),
    cls: "sanctuary-tier-ordained",
  },
  lay: {
    title: t("Hàng Phật tử & Cư sĩ"),
    subtitle: t("Cư sĩ · Phật tử · Thiện tín · Sơ tâm"),
    empty: t("Chưa có Phật tử trên bồ đoàn"),
    cls: "sanctuary-tier-lay",
  },
};

export interface SanctuarySeatingProps {
  seats: readonly SanctuarySeat[];
  now: number;
  skew: number;
  /** "split" separates practicing tiers ("Đang thiền") and online ranked seats ("Đang online"); "unified" seats everyone together in the 3 tiers. */
  mode?: "split" | "unified";
  showOnlineSection?: boolean;
}

/**
 * 3-tier temple hall seating organized strictly by meditation rank:
 *   Row 1: Pháp tòa Tôn túc (Levels 7–9, gold cushions, highest rank centered)
 *   Row 2: Hàng Tăng chúng (Levels 5–6, saffron cushions)
 *   Row 3: Hàng Phật tử & Cư sĩ (Levels 0–4, lam cushions)
 */
export function SanctuarySeating({ seats, now, skew, mode = "split", showOnlineSection = true }: SanctuarySeatingProps) {
  const [selected, setSelected] = useState<SanctuarySeat | null>(null);

  const practicing = seats.filter(seat => seat.activity !== "online");
  const onlineFriends = seats.filter(seat => seat.activity === "online" && !seat.isMe);
  const chantingCount = practicing.filter(seat => seat.activity === "chant").length;
  const activeCount = practicing.filter(seat => seat.activity === "chant" || seat.activity === "sit").length;

  const hallSeats = useMemo(() => (mode === "unified" ? seats : practicing), [mode, seats, practicing]);
  const arranged = useMemo(() => arrangeSanctuarySeats(hallSeats), [hallSeats]);
  const orderedOnline = useMemo(() => [...onlineFriends].sort((a, b) => b.level - a.level || a.userId.localeCompare(b.userId)), [onlineFriends]);

  const renderTier = (tier: SeatTier, items: readonly SanctuarySeat[], hideWhenEmpty: boolean) => {
    if (hideWhenEmpty && items.length === 0) return null;
    const meta = tierMeta[tier];
    return <div key={tier} className={`sanctuary-tier ${meta.cls}`}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--ink)]">{meta.title}</h3>
        <span className="text-xs text-[var(--muted)]">{meta.subtitle}</span>
      </div>
      {items.length > 0 ? <div className="flex flex-wrap justify-center gap-2">
        {items.map(seat => <div key={seat.userId} role="listitem">
          <SeatCushion seat={seat} tier={tier} now={now} skew={skew} onSelect={() => setSelected(seat)} />
        </div>)}
      </div> : <p className="py-1 text-center text-xs text-[var(--muted)]">{meta.empty}</p>}
    </div>;
  };

  return <section aria-label={t("Sơ đồ chỗ ngồi Chánh điện")} className="space-y-4">
    <div className="sanctuary-hall space-y-3 p-3.5 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
          {activeCount > 0 && <span className="live-dot" aria-hidden />}
          {mode === "unified"
            ? t("Chánh điện theo chức vụ · {0} hiện diện", seats.length)
            : t("Đang thiền · {0}", activeCount)}
        </h2>
        {chantingCount > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:text-amber-200">
          <MokugyoMark className="size-3.5" /> {t("{0} đang tụng kinh", chantingCount)}
        </span>}
      </div>

      {hallSeats.length > 0 ? <div role="list" aria-label={mode === "unified" ? t("Chỗ ngồi Chánh điện") : t("Đang thiền")} className="space-y-2.5">
        {renderTier("elder", arranged.elder, false)}
        {renderTier("ordained", arranged.ordained, false)}
        {renderTier("lay", arranged.lay, false)}
      </div> : <div className="space-y-2 py-2 text-center">
        <p className="text-sm text-[var(--muted)]">{mode === "unified" ? t("Chánh điện đang yên tĩnh. Hãy bắt đầu khóa lễ hoặc mở trạng thái online.") : t("Chưa ai ngồi. Bạn mở đầu nhé.")}</p>
        <div className="flex flex-wrap justify-center gap-2 text-xs text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-yellow-500/30 bg-yellow-400/10 px-2.5 py-1">{t("Hàng 1: Tôn túc")}</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1">{t("Hàng 2: Tăng chúng")}</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-400/30 bg-slate-400/10 px-2.5 py-1">{t("Hàng 3: Phật tử & Cư sĩ")}</span>
        </div>
      </div>}
    </div>

    {mode === "split" && showOnlineSection && <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">{t("Đang online · {0}", orderedOnline.length)}</h2>
        {orderedOnline.length > 0 && <span className="text-xs text-[var(--muted)]">{t("Xếp theo chức vụ")}</span>}
      </div>
      {orderedOnline.length > 0 ? <ul aria-label={t("Đang online")} className="flex flex-wrap gap-2">
        {orderedOnline.map(seat => {
          const tier = seatTierOf(seat.level);
          return <li key={seat.userId}>
            <SeatCushion seat={seat} tier={tier} now={now} skew={skew} onSelect={() => setSelected(seat)} />
          </li>;
        })}
      </ul> : <p className="text-sm text-[var(--muted)]">
        {t("Bạn bè chia sẻ trạng thái online sẽ hiện ở đây khi mở app.")}{" "}
        <Link to="/me/privacy" className="inline-flex min-h-11 items-center font-semibold text-[var(--ink)] underline">{t("Chia sẻ của tôi")}</Link>
      </p>}
    </div>}

    {selected && <SeatDetailDialog seat={selected} now={now} skew={skew} onClose={() => setSelected(null)} />}
  </section>;
}

function SeatCushion({ seat, tier, now, skew, onSelect }: {
  seat: SanctuarySeat; tier: SeatTier; now: number; skew: number; onSelect: () => void;
}) {
  const display = seat.dharmaName ?? seat.name;
  const seconds = seatSeconds(seat, now, skew);
  const statusLabel = seat.activity === "chant"
    ? (seat.beads > 0 ? t("{0} biến", seat.beads) : t("Tụng kinh"))
    : seat.activity === "sit"
      ? clock(seconds)
      : seat.activity === "paused"
        ? t("tạm dừng")
        : t("Online");

  return <button type="button" onClick={onSelect}
    className={`sanctuary-cushion sanctuary-cushion-${tier} ${seat.activity === "online" ? "sanctuary-cushion-online" : ""} ${seat.activity === "paused" ? "sanctuary-cushion-paused" : ""}`}>
    <span className="relative inline-flex">
      <RankAvatar name={seat.name} src={seat.avatarUrl} level={seat.level} className={tier === "elder" ? "size-12" : "size-11"} />
      {seat.activity === "chant" && <span className="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full border-2 border-[var(--surface)] bg-amber-400 text-[#1f1524]" aria-hidden>
        <MokugyoMark className="size-3" />
      </span>}
      {seat.activity === "sit" && <span className="absolute -bottom-0.5 -right-0.5 grid size-4 place-items-center rounded-full bg-[var(--surface)]" aria-hidden>
        <span className="live-dot block" />
      </span>}
      {seat.activity === "online" && <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-[var(--surface)] bg-emerald-400" aria-hidden />}
    </span>
    <span className={`sanctuary-mat sanctuary-mat-${tier}`} aria-hidden />
    {seat.level > 0 && <LevelChip level={seat.level} className="mb-0.5" />}
    <b className="w-full truncate text-xs font-bold leading-tight text-[var(--ink)]">{display}</b>
    {(seat.dharmaName || seat.isMe) && <small className="w-full truncate text-xs leading-tight text-[var(--muted)]">{seat.isMe ? t("Bạn") : seat.name}</small>}
    <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold tabular-nums text-[var(--muted)]">
      {statusLabel}
    </span>
  </button>;
}

function SeatDetailDialog({ seat, now, skew, onClose }: {
  seat: SanctuarySeat; now: number; skew: number; onClose: () => void;
}) {
  const tier = seatTierOf(seat.level);
  const sutra = seat.sutra ? sutraById(seat.sutra) : null;
  const seconds = seatSeconds(seat, now, skew);
  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} size="sm"
    title={meditationName(seat)}
    description={tierMeta[tier].title}>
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
        {seat.activity === "sit" && <p className="font-semibold tabular-nums">
          {t("Đang ngồi thiền · {0}", clock(seconds))}
        </p>}
        {seat.activity === "paused" && <p className="font-semibold tabular-nums text-[var(--muted)]">
          {t("Phiên đang tạm dừng · {0}", clock(seconds))}
        </p>}
        {seat.activity === "online" && <p className="inline-flex items-center gap-2 font-semibold text-[var(--ok)]">
          <span className="size-2 rounded-full bg-emerald-400" aria-hidden /> {t("Đang trực tuyến")}
        </p>}
      </div>
      {seat.level > 0 && <p className="text-xs text-[var(--muted)]">{levels[seat.level].line}</p>}
    </div>
  </DialogPanel>;
}
