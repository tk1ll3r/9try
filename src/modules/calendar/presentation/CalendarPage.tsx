import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Download, FileUp, Link2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { localDateKey } from "../../../kernel/dates";
import { errorMessage } from "../../../kernel/errors";
import { useAgenda, useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { MoreMenu } from "../../../kernel/ui/MoreMenu";
import { calendarModule } from "../calendar.module";
import { clock, dayTitle, entryOf, entryOfAgenda, isDay, shiftDays, startOfDay, type CalendarEntry } from "../domain/calendarView";
import { toIcs } from "../domain/icsExport";
import type { CalendarOccurrence } from "../domain/Occurrence";
import type { EventSeed } from "../domain/quickEvent";
import { CalendarBoard } from "./CalendarBoard";
import { CalendarFeedCard } from "./CalendarFeedCard";
import { EventDialog } from "./EventDialog";
import { calendarKey } from "./keys";
import { NewEventDialog } from "./NewEventDialog";
import { t } from "../../../kernel/i18n";

// Reading an .ics file needs a parser that most visits never use.
const IcsImportCard = lazy(() => import("./IcsImportCard").then(m => ({ default: m.IcsImportCard })));

/** The user's calendar: their own events and classes, with what other modules put on it, such as confirmed meetups. */
export function CalendarPage() {
  const calendar = useModule(calendarModule);
  const loadAgenda = useAgenda();
  const navigate = useNavigate();
  const queries = useQueryClient();
  const today = localDateKey(new Date());
  // Another screen can open the calendar on a day: /calendar?date=2026-10-08.
  const [params, setParams] = useSearchParams();
  const wanted = params.get("date");
  const [day, setDay] = useState(() => isDay(wanted) ? wanted : today);
  useEffect(() => { if (isDay(wanted)) setDay(wanted); }, [wanted]);
  const [range, setRange] = useState<[from: string, until: string]>();
  const [adding, setAdding] = useState<EventSeed>({ day });
  const [addOpen, setAddOpen] = useState(false);
  // `opened` counts the openings, so an event opened again after a change shows its new values.
  const [selected, setSelected] = useState<CalendarOccurrence | null>(null);
  const [opened, setOpened] = useState(0);
  const [editOpen, setEditOpen] = useState(false);
  const [extra, setExtra] = useState<"" | "import" | "feed">("");
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");

  // While another week or month loads, the days already on screen stay.
  const shown = useQuery({
    queryKey: [...calendarKey, "days", ...(range ?? [])],
    enabled: !!range,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const [from, until] = range!.map(startOfDay);
      const [events, agenda] = await Promise.all([calendar.listOccurrences(from, until), loadAgenda(from, until)]);
      return { events, entries: [...events.map(entryOf), ...agenda.map(entryOfAgenda)] };
    },
  });

  function add(seed: EventSeed) {
    setNotice("");
    setAdding(seed);
    setAddOpen(true);
  }
  // Another screen can ask for a new event by name: /calendar?new=Cà phê. The name leaves the address once it is taken.
  const asked = params.get("new");
  useEffect(() => {
    if (asked === null) return;
    add({ day: today, title: asked.slice(0, 240) });
    setParams(current => { current.delete("new"); return current; }, { replace: true });
  }, [asked]);
  // A copy starts from the same name, time, length and place. Who sees it is not copied: a new event is private.
  function duplicate(event: CalendarOccurrence) {
    setEditOpen(false);
    const from = new Date(event.start);
    add(event.allDay
      ? { day: event.start, lastDay: shiftDays(event.end, -1), title: event.title, place: event.place ?? "" }
      : { day: localDateKey(from), time: clock(from.getHours() * 60 + from.getMinutes()), minutes: (new Date(event.end).getTime() - from.getTime()) / 60_000, title: event.title, place: event.place ?? "" });
  }
  // What another module put on the calendar is changed on that module's screen.
  function open(entry: CalendarEntry) {
    if (entry.to) { navigate(entry.to); return; }
    const occurrence = shown.data?.events.find(event => event.id === entry.id);
    if (!occurrence) return;
    setNotice("");
    setSelected(occurrence);
    setOpened(count => count + 1);
    setEditOpen(true);
  }
  async function exportIcs() {
    setProblem("");
    try {
      const url = URL.createObjectURL(new Blob([toIcs(await calendar.listEvents())], { type: "text/calendar" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "gnouht-lich.ics";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (cause) { setProblem(errorMessage(cause, t("Chưa xuất được lịch. Hãy thử lại."))); }
  }

  const handleRange = useCallback((from: string, until: string) => setRange([from, until]), []);
  const handleAdd = useCallback((onDay: string, time?: string) => add({ day: onDay, time }), []);
  const failed = problem || (shown.isError ? errorMessage(shown.error, t("Chưa tải được lịch.")) : "");
  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-sm font-semibold text-[var(--muted)]">{dayTitle(today)}</p>
        <h1 className="mt-1 text-4xl font-black tracking-[-.045em]">{t("Lịch")}</h1>
      </div>
      <div className="flex items-center gap-2">
        <Button id="create-event-trigger" onClick={() => add({ day })}><CalendarPlus size={17} /> {t("Thêm sự kiện")}</Button>
        <MoreMenu label={t("Nhập, xuất và liên kết lịch")}>
          <button type="button" onClick={() => setExtra(extra === "import" ? "" : "import")}><FileUp size={17} /> {extra === "import" ? t("Ẩn nhập lịch .ics") : t("Nhập lịch .ics")}</button>
          <button type="button" onClick={() => void exportIcs()}><Download size={17} /> {t("Xuất lịch .ics")}</button>
          <button type="button" onClick={() => setExtra(extra === "feed" ? "" : "feed")}><Link2 size={17} /> {extra === "feed" ? t("Ẩn liên kết lịch") : t("Liên kết lịch")}</button>
        </MoreMenu>
      </div>
    </header>

    {failed && <div role="alert" className="flex flex-wrap items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-4 text-sm font-semibold text-[var(--danger)]"><span>{failed}</span>{shown.isError && <Button variant="ghost" disabled={shown.isFetching} onClick={() => void shown.refetch()}>{t("Thử tải lại")}</Button>}</div>}
    {notice && <div role="status" className="rounded-2xl border border-[var(--border)] bg-[var(--soft)] p-4 text-sm font-semibold">{notice}</div>}

    {extra === "import" && <Suspense fallback={<div role="status" aria-label={t("Đang tải công cụ nhập lịch…")} className="skeleton h-40 rounded-[var(--r-lg)] border border-[var(--border)]" />}><IcsImportCard onImported={() => queries.invalidateQueries({ queryKey: calendarKey })} /></Suspense>}
    {extra === "feed" && <CalendarFeedCard />}

    <CalendarBoard entries={shown.data?.entries ?? []} day={day} onDay={setDay} onRange={handleRange} onOpen={open} onAdd={handleAdd} />

    <NewEventDialog open={addOpen} onOpenChange={setAddOpen} at={adding} onCreated={setDay} />
    {selected && <EventDialog key={opened} occurrence={selected} open={editOpen} onOpenChange={setEditOpen} onDone={setNotice} onDuplicate={() => duplicate(selected)} />}
  </div>;
}
