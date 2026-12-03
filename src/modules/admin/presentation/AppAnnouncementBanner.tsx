import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Info, Sparkles, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { adminModule } from "../admin.module";

const toneStyles = {
  info: "border-[color-mix(in_srgb,var(--info)_35%,transparent)] bg-[var(--info-bg)] text-[var(--ink)]",
  warn: "border-[color-mix(in_srgb,var(--warn)_40%,transparent)] bg-[var(--warn-bg)] text-[var(--ink)]",
  promo: "border-[color-mix(in_srgb,var(--brand)_35%,transparent)] bg-[color-mix(in_srgb,var(--brand)_10%,var(--surface))] text-[var(--ink)]",
} as const;

const toneIcons = { info: Info, warn: AlertTriangle, promo: Sparkles } as const;

/** Live global announcement banner controlled from /admin/controls. Renders nothing when off or dismissed. */
export function AppAnnouncementBanner() {
  const admin = useModule(adminModule);
  const [dismissedKey, setDismissedKey] = useState<string | null>(() => {
    try { return sessionStorage.getItem("gnouht-banner-dismissed"); } catch { return null; }
  });
  const config = useQuery({
    queryKey: ["runtime-config"],
    queryFn: () => admin.runtimeConfig(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const data = config.data;
  if (!data?.bannerEnabled || !data.bannerTitle) return null;
  const sig = `${data.bannerTone}:${data.bannerTitle}:${data.bannerBody}:${data.bannerPath}`;
  if (dismissedKey === sig) return null;

  const Icon = toneIcons[data.bannerTone];
  function dismiss() {
    setDismissedKey(sig);
    try { sessionStorage.setItem("gnouht-banner-dismissed", sig); } catch { /* ignore */ }
  }

  return <div role="status" className={`flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-sm shadow-[var(--e1)] ${toneStyles[data.bannerTone]}`}>
    <Icon size={18} aria-hidden="true" className="shrink-0" />
    <div className="min-w-0 flex-1">
      <b className="font-bold">{data.bannerTitle}</b>
      {data.bannerBody && <span className="ml-1.5 text-[var(--muted)]">{data.bannerBody}</span>}
    </div>
    {data.bannerPath && (
      <Link to={data.bannerPath} className="pressable inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-[var(--surface)] px-3 text-xs font-bold text-[var(--ink)]">
        {t("Xem")} <ArrowRight size={14} aria-hidden="true" />
      </Link>
    )}
    <button type="button" aria-label={t("Đóng thông báo")} onClick={dismiss}
      className="pressable grid size-11 shrink-0 place-items-center rounded-xl text-[var(--muted)] hover:bg-[var(--soft)]">
      <X size={16} aria-hidden="true" />
    </button>
  </div>;
}
