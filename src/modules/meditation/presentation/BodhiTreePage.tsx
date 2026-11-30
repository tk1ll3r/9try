import { EyeOff, Flag, Globe, HandHeart, Lock, Plus, Share2, Trash2 } from "lucide-react";
import { lazy, memo, Suspense, useCallback, useMemo, useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { locale, t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { shareCard } from "../../../kernel/shareCard";
import { Button } from "../../../kernel/ui/Button";
import { Chip } from "../../../kernel/ui/Chip";
import { DialogPanel } from "../../../kernel/ui/DialogPanel";
import { useAction } from "../../../kernel/useAction";
import {
  ribbonMeta, ticketLabel, treeGrowthProgress, wishRibbons,
  type BodhiWish, type WishRibbon, type WishVisibility,
} from "../domain/BodhiTree";
import { levels, meditationKey, meditationName } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { BodhiTreeSvg } from "./BodhiTreeSvg";
import { buzz } from "./device";
import "./meditation.css";
import { LevelChip, RankAvatar } from "./rank";
import { useBodhiTree, useMeditationProfile } from "./useMeditation";
import { WishMissionsDialog } from "./WishMissionsDialog";

const ReportDialog = lazy(() => import("../../../kernel/ui/ReportDialog"));

type WishFilter = "all" | "mine" | "gold";

/**
 * Cây Cổ Thụ Điều Ước Toàn Server (/meditate/tree):
 * Shared across the entire server, grows through 5 stages as wishes are hung (including private wishes),
 * with server-enforced wish tickets from daily rank privileges, level-ups, and posting/meditation streaks.
 */
export function BodhiTreePage() {
  const { repository } = useModule(meditationModule);
  const tree = useBodhiTree(60);
  const profile = useMeditationProfile();
  const { run, pending, error } = useAction(meditationKey);
  const [filter, setFilter] = useState<WishFilter>("all");
  const [composing, setComposing] = useState(false);
  const [missionsOpen, setMissionsOpen] = useState(false);
  const [selectedWish, setSelectedWish] = useState<BodhiWish | null>(null);
  const [removingWish, setRemovingWish] = useState<BodhiWish | null>(null);
  const [blessingId, setBlessingId] = useState<string | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);

  const data = tree.data;
  const growth = treeGrowthProgress(data?.totalWishes ?? 0);
  const quota = data?.myQuota;

  const filteredWishes = useMemo(() => {
    const list = data?.wishes ?? [];
    if (filter === "mine") return list.filter(item => item.isMe);
    if (filter === "gold") return list.filter(item => item.ribbon === "gold" || item.ribbon === "saffron");
    return list;
  }, [data?.wishes, filter]);

  const groupedTickets = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ticket of quota?.tickets ?? []) {
      const label = ticketLabel(ticket.source, ticket.key);
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()];
  }, [quota?.tickets]);

  const liveSelected = selectedWish ? (data?.wishes.find(w => w.id === selectedWish.id) ?? selectedWish) : null;

  const bless = useCallback((wish: BodhiWish) => {
    setBlessingId(wish.id);
    buzz(10);
    run(() => repository.toggleBlessing(wish.id), () => setBlessingId(null));
  }, [repository, run]);

  const requestRemove = useCallback((wish: BodhiWish) => {
    setRemovingWish(wish);
  }, []);

  return <div className="space-y-5">
    <header>
      <p className="text-sm font-semibold text-[var(--muted)]">
        {t("{0} điều ước · {1} người gieo duyên", data?.totalWishes ?? 0, data?.contributors ?? 0)}
      </p>
      <h1 className="mt-1 text-3xl font-black tracking-[-.04em] sm:text-4xl">{t("Cây Cổ Thụ")}</h1>
    </header>

    {tree.isError && <p role="alert" className="rounded-2xl bg-[var(--soft)] p-4 text-sm text-[var(--danger)]">
      {errorMessage(tree.error, t("Không tải được Cây Cổ Thụ."))}
    </p>}

    {/* Interactive 5-stage Bodhi Tree hero */}
    <section aria-label={t("Cây Cổ Thụ cộng đồng")} className="bodhi-stage relative overflow-hidden rounded-[var(--r-xl)] border border-[var(--border)] px-4 pb-5 pt-4 shadow-e3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <span className="rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-bold text-emerald-200">
          {t("Tầng {0}/5 · {1}", growth.stage.stage, growth.stage.name)}
        </span>
        <span className="text-xs font-semibold tabular-nums text-amber-100/85">
          {t("{0} điều ước", data?.totalWishes ?? 0)}
        </span>
      </div>

      <div className="mt-1">
        <BodhiTreeSvg
          totalWishes={data?.totalWishes ?? 0}
          wishes={data?.wishes ?? []}
          selectedWishId={liveSelected?.id ?? null}
          onSelectWish={setSelectedWish}
        />
      </div>

      <div className="mx-auto mt-1 max-w-md space-y-1.5 text-center">
        <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar"
          aria-label={t("Tiến độ trưởng thành Cây Cổ Thụ")}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(growth.ratio * 100)}>
          <div className="h-full origin-left rounded-full bg-emerald-400 transition-transform duration-700"
            style={{ transform: `scaleX(${Math.max(0.03, growth.ratio)})` }} />
        </div>
        <p className="text-xs text-slate-200">
          {growth.next
            ? t("Còn {0} điều ước nữa → {1}", growth.remaining, growth.next.name)
            : t("Đã đạt tầng Đại Thụ")}
          {(data?.wishes.length ?? 0) > 0 ? ` · ${t("Chạm dải lụa để đọc")}` : ""}
        </p>
      </div>
    </section>

    {/* Personal Wish Quota Card */}
    <section aria-label={t("Thẻ Nguyện của bạn")} className="rounded-[var(--r-xl)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-lg font-black text-[var(--ink)]">
            {quota && quota.availableCount > 0
              ? t("{0} lượt treo ước", quota.availableCount)
              : t("Chưa có lượt treo ước")}
          </h2>
          {quota && quota.dailyLimit > 0 && <p className="text-xs text-[var(--muted)]">
            {t("Đặc quyền {0}: {1}/{2} hôm nay", levels[quota.level].title || t("tu sĩ"), quota.dailyUsed, quota.dailyLimit)}
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!quota || quota.availableCount <= 0}
            onClick={() => setComposing(true)}
            className="pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-[var(--ink)] px-4 text-sm font-bold text-[var(--paper)] disabled:cursor-not-allowed disabled:opacity-50">
            <Plus size={17} aria-hidden /> {t("Viết điều ước")}
          </button>
          <button type="button" onClick={() => setMissionsOpen(true)}
            className="pressable inline-flex min-h-11 shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--soft)] px-4 text-sm font-bold text-[var(--ink)]">
            {t("Nhiệm vụ")}
          </button>
        </div>
      </div>

      {groupedTickets.length > 0 && <ul aria-label={t("Nguồn lượt treo điều ước")} className="mt-3 flex flex-wrap gap-1.5">
        {groupedTickets.slice(0, 5).map(([label, count]) => (
          <li key={label}
            className="rounded-full border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] px-3 py-1 text-xs font-semibold text-[var(--warn)]">
            {count > 1 ? `${label} ×${count}` : label}
          </li>
        ))}
        {groupedTickets.length > 5 && <li className="rounded-full bg-[var(--soft)] px-2.5 py-1 text-xs font-bold text-[var(--muted)]">
          +{groupedTickets.length - 5}
        </li>}
      </ul>}
    </section>

    {/* Community Wish List */}
    <section aria-label={t("Những điều ước trên cây")} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
          {t("Điều ước · {0}", filteredWishes.length)}
        </h2>
        <div role="group" aria-label={t("Lọc điều ước")} className="flex flex-wrap gap-1.5">
          <Chip pressed={filter === "all"} onClick={() => setFilter("all")}>{t("Tất cả")}</Chip>
          <Chip pressed={filter === "mine"} onClick={() => setFilter("mine")}>{t("Của tôi")}</Chip>
          <Chip pressed={filter === "gold"} onClick={() => setFilter("gold")}>{t("Tăng đoàn")}</Chip>
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}

      {tree.isPending && <div role="status" aria-label={t("Đang tải Cây Cổ Thụ")} className="space-y-2">
        <div className="skeleton h-24" /><div className="skeleton h-24" />
      </div>}

      {tree.isSuccess && filteredWishes.length === 0 && <p className="rounded-[var(--r-lg)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-5 text-center text-sm text-[var(--muted)]">
        {filter === "all"
          ? t("Chưa có điều ước nào trên cây.")
          : t("Chưa có điều ước nào trong mục này.")}
      </p>}

      <ul className="space-y-2.5" aria-label={t("Danh sách điều ước")}>
        {filteredWishes.map(wish => <WishCard
          key={wish.id}
          wish={wish}
          blessing={pending && blessingId === wish.id}
          onBless={bless}
          onRemove={wish.isMe ? requestRemove : undefined}
          onReport={wish.isMe || wish.visibility === "private" ? undefined : setReporting}
        />)}
      </ul>
    </section>

    {/* Compose new wish dialog */}
    {composing && quota && <HangWishDialog
      quota={quota}
      onClose={() => setComposing(false)}
      onHung={() => { setComposing(false); buzz([18, 40, 18]); }}
    />}

    {/* Floating Missions Dialog */}
    {missionsOpen && quota && <WishMissionsDialog
      quota={quota}
      profile={profile.data}
      onClose={() => setMissionsOpen(false)}
      onOpenCompose={() => setComposing(true)}
    />}

    {/* Selected ribbon dialog from clicking the SVG tree */}
    {liveSelected && <DialogPanel open onOpenChange={open => { if (!open) setSelectedWish(null); }} size="sm"
      title={ribbonMeta(liveSelected.ribbon).label}
      description={ribbonMeta(liveSelected.ribbon).meaning}>
      <div className="space-y-4">
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-base font-medium leading-7 text-[var(--ink)]">
          “{liveSelected.body}”
        </p>
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted)]">
          <WishAuthor wish={liveSelected} />
          <span>{formatDate(liveSelected.createdAt)}</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <button type="button" disabled={pending && blessingId === liveSelected.id} onClick={() => bless(liveSelected)}
            className={`pressable inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full px-4 text-sm font-bold ${liveSelected.blessedByMe ? "border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] text-[var(--warn)]" : "bg-[var(--ink)] text-[var(--paper)]"}`}>
            <HandHeart size={17} aria-hidden />
            {liveSelected.blessedByMe ? t("Đã hồi hướng ({0})", liveSelected.blessings) : t("Hồi hướng ({0})", liveSelected.blessings)}
          </button>
          {!liveSelected.isMe && liveSelected.visibility !== "private" && <button type="button" onClick={() => { setReporting(liveSelected.id); setSelectedWish(null); }}
            className="pressable grid size-11 shrink-0 place-items-center rounded-full bg-[var(--soft)] text-[var(--muted)]"
            aria-label={t("Báo cáo điều ước này")}>
            <Flag size={17} />
          </button>}
          {liveSelected.isMe && <button type="button" onClick={() => void shareCard({ eyebrow: t("Điều ước của tôi"), title: t("Cây Điều Ước"), quote: liveSelected.body, hue: ribbonMeta(liveSelected.ribbon).fill }, "dieu-uoc").catch(() => undefined)}
            className="pressable grid size-11 shrink-0 place-items-center rounded-full bg-[var(--soft)] text-[var(--muted)]"
            aria-label={t("Chia sẻ điều ước lên Story")}>
            <Share2 size={17} />
          </button>}
          {liveSelected.isMe && <button type="button" onClick={() => { setRemovingWish(liveSelected); setSelectedWish(null); }}
            className="pressable grid size-11 shrink-0 place-items-center rounded-full bg-[var(--soft)] text-[var(--danger)]"
            aria-label={t("Gỡ điều ước này")}>
            <Trash2 size={17} />
          </button>}
        </div>
      </div>
    </DialogPanel>}

    {reporting && <Suspense fallback={null}><ReportDialog kind="wish" id={reporting} onClose={() => setReporting(null)} /></Suspense>}

    {/* Remove wish confirmation */}
    {removingWish && <DialogPanel open onOpenChange={open => { if (!open) setRemovingWish(null); }} busy={pending} size="sm"
      title={t("Gỡ điều ước?")}
      description={t("Lượt đã dùng sẽ không hoàn lại.")}>
      <div className="space-y-4">
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-3 text-sm text-[var(--ink)]">“{removingWish.body}”</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" disabled={pending} onClick={() => setRemovingWish(null)}>{t("Giữ lại")}</Button>
          <Button disabled={pending} onClick={() => run(() => repository.removeWish(removingWish.id), () => setRemovingWish(null))}>{t("Gỡ xuống")}</Button>
        </div>
      </div>
    </DialogPanel>}
  </div>;
}

const WishCard = memo(function WishCard({ wish, blessing, onBless, onRemove, onReport }: {
  wish: BodhiWish; blessing: boolean; onBless: (wish: BodhiWish) => void; onRemove?: (wish: BodhiWish) => void; onReport?: (id: string) => void;
}) {
  const meta = ribbonMeta(wish.ribbon);
  return <li className="wish-card-cv relative overflow-hidden rounded-[var(--r-lg)] border border-[var(--border)] bg-[var(--surface)] py-3.5 pl-4 pr-3.5">
    <span className="absolute inset-y-0 left-0 w-1.5" style={{ backgroundColor: meta.fill }} aria-hidden />
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold ${meta.badgeClass}`}>{meta.label}</span>
          <span className="text-xs text-[var(--muted)]">{ticketLabel(wish.grantSource, wish.grantKey)}</span>
        </div>
        <p className="text-sm font-medium leading-6 text-[var(--ink)]">{wish.body}</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--muted)]">
          <WishAuthor wish={wish} />
          <span>· {formatDate(wish.createdAt)}</span>
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1">
        <button type="button" disabled={blessing} onClick={() => onBless(wish)}
          aria-pressed={wish.blessedByMe}
          aria-label={wish.blessedByMe ? t("Bỏ hồi hướng ({0})", wish.blessings) : t("Hồi hướng cho điều ước này ({0})", wish.blessings)}
          className={`pressable inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-bold ${wish.blessedByMe ? "border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] text-[var(--warn)]" : "border border-[var(--border)] bg-[var(--soft)] text-[var(--ink)]"}`}>
          <HandHeart size={16} aria-hidden />
          <span className="tabular-nums">{wish.blessings}</span>
        </button>
        {onRemove && <button type="button" onClick={() => onRemove(wish)}
          aria-label={t("Gỡ điều ước của bạn")}
          className="pressable grid size-11 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--danger)]">
          <Trash2 size={16} />
        </button>}
        {onReport && <button type="button" onClick={() => onReport(wish.id)}
          aria-label={t("Báo cáo điều ước này")}
          className="pressable grid size-11 place-items-center rounded-full text-[var(--muted)] hover:bg-[var(--soft)]">
          <Flag size={15} />
        </button>}
      </div>
    </div>
  </li>;
});

function WishAuthor({ wish }: { wish: BodhiWish }) {
  if (wish.visibility === "private") {
    return <span className="inline-flex items-center gap-1 font-semibold text-[var(--muted)]">
      <Lock size={13} aria-hidden /> {t("Riêng tư")}
    </span>;
  }
  if (wish.visibility === "anonymous") {
    return <span className="inline-flex items-center gap-1 font-semibold text-[var(--muted)]">
      <EyeOff size={13} aria-hidden /> {wish.isMe ? t("Ẩn danh (bạn)") : t("Ẩn danh")}
    </span>;
  }
  const display = meditationName({ name: wish.name ?? t("Đồng tu"), level: wish.authorLevel, dharmaName: wish.authorDharmaName });
  return <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--ink)]">
    <RankAvatar name={wish.name ?? ""} src={wish.avatarUrl} level={wish.authorLevel} className="size-6" />
    <span>{display}</span>
    <LevelChip level={wish.authorLevel} />
  </span>;
}

function HangWishDialog({ quota, onClose, onHung }: {
  quota: NonNullable<ReturnType<typeof useBodhiTree>["data"]>["myQuota"];
  onClose: () => void;
  onHung: () => void;
}) {
  const { repository } = useModule(meditationModule);
  const { run, pending, error } = useAction(meditationKey);
  const [body, setBody] = useState("");
  const [visibility, setVisibility] = useState<WishVisibility>("public");
  const defaultRibbon: WishRibbon = quota.allowedRibbons.includes("gold") ? "gold" : quota.allowedRibbons.includes("saffron") ? "saffron" : "red";
  const [ribbon, setRibbon] = useState<WishRibbon>(defaultRibbon);

  const trimmed = body.trim();
  const valid = trimmed.length >= 2 && trimmed.length <= 160;
  const nextTicket = quota.tickets[0];

  const visOptions: { id: WishVisibility; label: string; hint: string; icon: typeof Globe }[] = [
    { id: "public", label: t("Công khai"), hint: t("Hiện tên"), icon: Globe },
    { id: "anonymous", label: t("Ẩn danh"), hint: t("Giấu tên"), icon: EyeOff },
    { id: "private", label: t("Riêng tư"), hint: t("Chỉ mình thấy"), icon: Lock },
  ];

  return <DialogPanel open onOpenChange={open => { if (!open) onClose(); }} busy={pending} size="lg"
    title={t("Viết điều ước")}
    description={nextTicket ? t("Dùng lượt: {0}", ticketLabel(nextTicket.source, nextTicket.key)) : t("Treo dải lụa lên Cây Cổ Thụ.")}>
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      run(() => repository.hangWish(trimmed, visibility, ribbon), onHung);
    }}>
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor="bodhi-wish-body" className="text-sm font-semibold text-[var(--ink)]">{t("Lời nguyện ước")}</label>
          <span className="text-xs tabular-nums text-[var(--muted)]">{trimmed.length}/160</span>
        </div>
        <textarea id="bodhi-wish-body" rows={3} maxLength={160} value={body} onChange={event => setBody(event.target.value)}
          placeholder={t("Gửi một lời bình an…")}
          className="field mt-1.5 w-full resize-none text-sm leading-6 text-[var(--ink)]" />
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold text-[var(--ink)]">{t("Dải lụa")}</p>
        <div role="radiogroup" aria-label={t("Màu dải lụa")} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {wishRibbons.map(item => {
            const allowed = quota.allowedRibbons.includes(item.id);
            const active = ribbon === item.id;
            return <button key={item.id} type="button" role="radio" aria-checked={active} disabled={!allowed}
              onClick={() => allowed && setRibbon(item.id)}
              className={`pressable flex min-h-12 items-center gap-2 rounded-2xl border-2 px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${active ? "border-[var(--ink)] bg-[var(--soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
              <span className="size-3.5 shrink-0 rounded-full" style={{ backgroundColor: item.fill }} aria-hidden />
              <span className="min-w-0 flex-1">
                <b className="block truncate font-bold text-[var(--ink)]">{item.label}</b>
                <small className="block truncate text-xs text-[var(--muted)]">
                  {allowed ? item.meaning : t("Từ {0}", levels[item.minLevel].title)}
                </small>
              </span>
            </button>;
          })}
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-semibold text-[var(--ink)]">{t("Hiển thị")}</p>
        <div role="radiogroup" aria-label={t("Quyền hiển thị điều ước")} className="grid gap-2 sm:grid-cols-3">
          {visOptions.map(opt => {
            const Icon = opt.icon;
            const active = visibility === opt.id;
            return <button key={opt.id} type="button" role="radio" aria-checked={active}
              onClick={() => setVisibility(opt.id)}
              className={`pressable flex min-h-12 items-center gap-2 rounded-2xl border-2 px-3 py-2 text-left text-xs ${active ? "border-[var(--ink)] bg-[var(--soft)]" : "border-[var(--border)] bg-[var(--surface)]"}`}>
              <Icon size={15} className="shrink-0 text-[var(--muted)]" aria-hidden />
              <span className="min-w-0">
                <b className="block font-bold text-[var(--ink)]">{opt.label}</b>
                <small className="block text-xs text-[var(--muted)]">{opt.hint}</small>
              </span>
            </button>;
          })}
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}

      <div className="flex items-center justify-between gap-2 pt-1">
        <span className="text-xs font-semibold tabular-nums text-[var(--muted)]">
          {t("Còn {0} lượt", quota.availableCount)}
        </span>
        <Button type="submit" disabled={!valid || pending}>{t("Treo lên cây")}</Button>
      </div>
    </form>
  </DialogPanel>;
}

const formatDate = (iso: string) => {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(ts));
};
