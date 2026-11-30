import { FileUp, Users } from "lucide-react";
import { Link } from "react-router-dom";
import { useMemo, useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { useModule } from "../../../kernel/session";
import { calendarModule } from "../calendar.module";
import { chooseForImport, decodeCalendar, parseIcs, type IcsEvent, type IcsFile } from "../domain/ics";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { locale, t } from "../../../kernel/i18n";

/** How many events of a group the preview names before it only counts the rest. */
const named = 6;

const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString(locale, { day: "numeric", month: "numeric", year: "numeric" });
const moment = (value: string) => new Date(value).toLocaleString(locale, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
const clock = (value: string) => new Date(value).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

/** "Hằng tuần · Th 2 07:30–09:30 · đến 30/1/2027" */
function repeatText(event: IcsEvent): string {
  const rule = event.repeat!.rule === "daily" ? t("Hằng ngày") : event.repeat!.rule === "weekly" ? t("Hằng tuần") : t("Hằng tháng");
  const first = event.kind === "all_day" ? t("từ {0}", day(event.start))
    : `${new Date(event.start).toLocaleDateString(locale, event.repeat!.rule === "weekly" ? { weekday: "short" } : { day: "numeric", month: "numeric" })} ${clock(event.start)}–${clock(event.end)}`;
  const skipped = event.repeat!.exceptions.length;
  return [rule, first, event.repeat!.until ? t("đến {0}", day(event.repeat!.until)) : t("không có ngày kết thúc"), skipped ? t("{0} buổi nghỉ hoặc đổi", skipped) : ""].filter(Boolean).join(" · ");
}

/**
 * Reads a calendar file on this device, shows what it holds, and stores it in one request. `classes`
 * starts the card with weekly series going to the timetable, as on the timetable's own screen.
 */
export function IcsImportCard({ onImported, classes = false }: { onImported(): Promise<unknown>; classes?: boolean }) {
  const calendar = useModule(calendarModule);
  const [file, setFile] = useState<IcsFile | null>(null);
  const [skipEnded, setSkipEnded] = useState(true);
  const [asClasses, setAsClasses] = useState(classes);
  const [fileName, setFileName] = useState("");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  async function select(pickedFile?: File) {
    setFile(null); setFileName(pickedFile?.name ?? ""); setMessage(""); setProblem("");
    if (!pickedFile) return;
    try {
      setFile(parseIcs(decodeCalendar(new Uint8Array(await pickedFile.arrayBuffer()))));
    } catch (cause) {
      setProblem(cause instanceof Error && cause.message ? cause.message : t("Không đọc được file lịch này. Hãy xuất lại file từ ứng dụng lịch rồi thử lần nữa."));
    }
  }

  const preview = useMemo(() => {
    if (!file) return null;
    const picked = chooseForImport(file, { skipEnded });
    const singles = picked.chosen.filter(event => !event.repeat && !event.expanded);
    const series = picked.chosen.filter(event => event.repeat);
    const eachTime = picked.chosen.filter(event => event.expanded);
    const leftOut = [
      picked.ended ? t("{0} đã kết thúc", picked.ended) : "",
      file.skipped.cancelled ? t("{0} đã hủy", file.skipped.cancelled) : "",
      file.skipped.duplicate ? t("{0} trùng trong file", file.skipped.duplicate) : "",
      file.skipped.unreadable ? (file.unreadableLines.length
        ? t("{0} không đọc được (bắt đầu ở dòng {1})", file.skipped.unreadable, file.unreadableLines.join(", "))
        : t("{0} không đọc được", file.skipped.unreadable)) : "",
      picked.overLimit ? t("{0} vượt quá 1.000 sự kiện của một lần nhập", picked.overLimit) : "",
    ].filter(Boolean);
    const hasWeeklyClass = series.some(event => event.kind === "timed" && event.repeat?.rule === "weekly");
    return { picked, singles, series, eachTime, leftOut, hasWeeklyClass };
  }, [file, skipEnded]);

  async function importEvents() {
    if (!preview?.picked.chosen.length || busy) return;
    setBusy(true); setProblem("");
    try {
      const done = await calendar.importEvents(preview.picked.chosen, asClasses);
      setFile(null);
      setFileName("");
      setMessage(done.alreadyThere
        ? t("Đã nhập {0} sự kiện riêng tư. {1} sự kiện đã có từ lần nhập trước nên được giữ nguyên.", done.added, done.alreadyThere)
        : t("Đã nhập {0} sự kiện riêng tư.", done.added));
      await onImported();
    } catch (cause) {
      setProblem(errorMessage(cause, t("Chưa nhập được lịch. Hãy thử lại.")));
    } finally { setBusy(false); }
  }

  const group = "mt-3 rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm";
  const list = "mt-2 space-y-1 text-[var(--muted)]";
  const more = (count: number) => count > named && <li>{t("và {0} sự kiện khác", count - named)}</li>;
  const check = "flex min-h-11 items-center gap-3 text-sm";
  return <Card title={t("Nhập lịch .ics")} action={<FileUp size={19} className="text-[var(--muted)]" />}>
    <p className="mb-3 text-sm leading-6 text-[var(--muted)]">{t("Chọn file .ics xuất từ Google Calendar, Apple Calendar, Outlook hoặc trang của trường. File được đọc ngay trên máy này. Bạn xem trước rồi mới lưu, và mọi sự kiện nhập vào chỉ mình bạn thấy.")}</p>
    <label className="pressable inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--soft)] px-4 py-2 text-sm font-semibold text-[var(--ink)] focus-within:ring-2 focus-within:ring-[var(--focus)]">
      <FileUp size={17} aria-hidden />
      <span className="truncate">{fileName || t("Chọn file lịch .ics")}</span>
      <input aria-label={t("Chọn file lịch .ics")} type="file" accept=".ics,.ical,.ifb,text/calendar" className="sr-only" onChange={event => void select(event.currentTarget.files?.[0])} />
    </label>
    {problem && <p role="alert" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold leading-6 text-[var(--danger)]">{problem}</p>}

    {file && preview && <div aria-label={t("Xem trước file lịch")}>
      {preview.singles.length > 0 && <section className={group}>
        <h3 className="font-semibold">{t("Sự kiện một lần · {0}", preview.singles.length)}</h3>
        <ul className={list}>{preview.singles.slice(0, named).map(event => <li key={event.uid} className="break-words">{event.title} · {event.kind === "all_day" ? day(event.start) : moment(event.start)}</li>)}{more(preview.singles.length)}</ul>
      </section>}
      {preview.series.length > 0 && <section className={group}>
        <h3 className="font-semibold">{t("Lặp lại · {0}", preview.series.length)}</h3>
        <ul className={list}>{preview.series.slice(0, named).map(event => <li key={event.uid} className="break-words"><span className="text-[var(--ink)]">{event.title}</span> · {repeatText(event)}</li>)}{more(preview.series.length)}</ul>
      </section>}
      {preview.eachTime.length > 0 && <section className={group}>
        <h3 className="font-semibold">{t("Lặp theo kiểu khác · {0} lần", preview.eachTime.length)}</h3>
        <p className="mt-1 leading-6 text-[var(--muted)]">{t("{0} chuỗi lặp theo kiểu ứng dụng chưa có (cách tuần, hằng năm, “thứ ba tuần thứ hai”…). Mỗi lần diễn ra từ tháng trước tới 12 tháng tới được nhập thành một sự kiện riêng.", file.expandedSeries)}</p>
      </section>}
      {preview.leftOut.length > 0 && <section className={group}>
        <h3 className="font-semibold">{t("Không nhập")}</h3>
        <ul className={`${list} list-inside list-disc`}>{preview.leftOut.map(line => <li key={line}>{line}</li>)}</ul>
      </section>}
      {!preview.picked.chosen.length && <p role="status" className="mt-3 text-sm">{t("Không có sự kiện nào để nhập.")}{preview.picked.ended ? t(" Bỏ chọn “Bỏ sự kiện đã kết thúc” để nhập cả sự kiện cũ.") : ""}</p>}

      <div className="mt-3 grid gap-1">
        <label className={check}><input type="checkbox" className="size-4" checked={skipEnded} onChange={event => setSkipEnded(event.target.checked)} /> {t("Bỏ sự kiện đã kết thúc")}</label>
        {preview.hasWeeklyClass && <label className={check}><input type="checkbox" className="size-4" checked={asClasses} onChange={event => setAsClasses(event.target.checked)} /> {t("Lịch lặp hằng tuần là lớp học (hiện ở Thời khóa biểu)")}</label>}
      </div>
      {preview.picked.chosen.length > 0 && <Button className="mt-3" disabled={busy} onClick={() => void importEvents()}><FileUp size={16} /> {busy ? t("Đang nhập…") : t("Nhập {0} sự kiện", preview.picked.chosen.length)}</Button>}
      <p className="mt-2 text-xs leading-5 text-[var(--muted)]">{t("Nhập lại cùng file không tạo bản sao và không ghi đè những gì bạn đã sửa trong ứng dụng.")}</p>
    </div>}
    {message && <p role="status" className="mt-3 rounded-2xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] p-3 text-sm font-semibold text-[var(--ok)]">{message}</p>}
    {/* What a timetable is for here: the hours a friend is free at the same time. */}
    {message && <Link to="/free-time" className="pressable mt-2 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[var(--lime)] px-4 text-sm font-bold text-[#2b1422]"><Users size={16} aria-hidden="true" /> {t("Xem bạn nào trống cùng lúc")}</Link>}
  </Card>;
}
