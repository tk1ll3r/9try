import { Check, RotateCw, X } from "lucide-react";
import { t } from "../../../kernel/i18n";
import "./posting.css";
import { dismissMomentUpload, retryMomentUpload, useMomentUploads } from "./uploads";

/** The photos being sent, as a pill under the top edge: sending, done, or not sent with a way to try again. */
export function MomentUploadPill() {
  const uploads = useMomentUploads();
  const last = uploads.at(-1);
  return <div aria-live="polite" className="upload-pill-slot">
    {last && <div key={last.id} className="upload-pill" data-state={last.state}>
      <img src={last.preview} alt="" decoding="async" className="size-9 shrink-0 rounded-lg object-cover" />
      <span className="min-w-0 flex-1 text-sm font-semibold">
        {last.state === "sending" ? <span className="flex items-center gap-2">{t("Đang đăng ảnh…")}<i className="upload-spinner" aria-hidden /></span>
          : last.state === "done" ? <span className="flex items-center gap-1.5"><Check size={16} aria-hidden className="text-[var(--ok)]" />{t("Đã đăng ảnh")}</span>
          : <span className="block truncate text-[var(--danger)]">{last.problem}</span>}
        {uploads.length > 1 && <span className="block text-xs font-medium text-[var(--muted)]">{t("{0} ảnh đang chờ", uploads.length)}</span>}
      </span>
      {last.state === "failed" && <>
        <button type="button" onClick={() => retryMomentUpload(last.id)} className="pressable inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-[var(--cta)] px-3 text-sm font-bold text-[var(--on-cta)]"><RotateCw size={15} aria-hidden /> {t("Thử lại")}</button>
        <button type="button" aria-label={t("Bỏ ảnh này")} onClick={() => dismissMomentUpload(last.id)} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-[var(--soft)]"><X size={17} /></button>
      </>}
    </div>}
  </div>;
}
