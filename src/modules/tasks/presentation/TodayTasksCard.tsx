import { Check } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { TaskQuickAdd } from "./TaskQuickAdd";
import { useTaskChange, useTodayTasks } from "./useTasks";
import { t } from "../../../kernel/i18n";

/** Today's card: quick add, plus the open tasks that are overdue, due today or undated. */
export function TodayTasksCard() {
  const today = useTodayTasks();
  const { run, pending, error } = useTaskChange();
  const [undo, setUndo] = useState<{ id: string; completedAt: string } | null>(null);
  const tasks = today.data ?? [];
  const problem = error || (today.isError ? errorMessage(today.error, t("Chưa tải được công việc.")) : "");

  return <Card title={t("Việc cần làm · {0}", tasks.length)} action={<Link to="/me/organizer" className="card-link">{t("Tất cả việc")}</Link>}>
    <TaskQuickAdd placeholder={t("Thêm việc hôm nay…")} />
    {problem && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] bg-[var(--danger-bg)] p-3 text-sm font-semibold text-[var(--danger)]"><span>{problem}</span> <Button variant="ghost" disabled={pending || today.isFetching} onClick={() => void today.refetch()}>{t("Thử lại")}</Button></div>}
    {undo && <div role="status" className="mt-3 flex items-center justify-between gap-2 rounded-2xl border border-[color-mix(in_srgb,var(--ok)_35%,transparent)] bg-[var(--ok-bg)] p-3 text-sm font-semibold text-[var(--ok)]">{t("Đã hoàn thành việc.")}
      <Button variant="ghost" disabled={pending} onClick={() => run(service => service.undoCompletion(undo.id, undo.completedAt), () => setUndo(null))}>{t("Hoàn tác")}</Button></div>}
    <div className="mt-4 space-y-1.5">{tasks.length ? tasks.map(task => <button key={task.id} type="button" disabled={pending} aria-label={t("Hoàn thành: {0}", task.title)}
      onClick={() => run(service => service.complete(task.id), completedAt => setUndo({ id: task.id, completedAt }))} className="pressable group flex min-h-11 w-full items-center gap-3 rounded-xl border border-transparent p-3 text-left hover:border-[var(--border)] hover:bg-[var(--soft)]">
      <span className="grid size-6 shrink-0 place-items-center rounded-lg border-[1.5px] border-[var(--field-line)] group-hover:border-[var(--ok)]"><Check size={15} className="opacity-0 transition-opacity group-hover:opacity-100" /></span>
      <span className="min-w-0 flex-1"><span className="block font-semibold">{task.title}</span><span className="text-xs text-[var(--muted)]">{task.dueLabel}{task.isOverdue() ? t(" · Quá hạn") : ""}{task.tags.map(name => ` · #${name}`).join("")}</span></span>
      {task.priority === "high" && <span className="rounded-full border border-[color-mix(in_srgb,var(--warn)_35%,transparent)] bg-[var(--warn-bg)] px-2.5 py-0.5 text-xs font-bold text-[var(--warn)]">{t("Quan trọng")}</span>}
    </button>) : !today.isError && (today.isPending
      ? <div role="status" aria-label={t("Đang tải việc…")} className="space-y-2 py-2">
          <span aria-hidden className="skeleton block h-14 rounded-xl border border-[var(--border)]" />
          <span aria-hidden className="skeleton block h-14 rounded-xl border border-[var(--border)]" />
        </div>
      : <p className="py-8 text-center text-sm text-[var(--muted)]">{t("Xong hết rồi! Thêm một việc mới ở trên.")}</p>)}</div>
  </Card>;
}
