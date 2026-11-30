import * as Dialog from "@radix-ui/react-dialog";
import { Check, ChevronDown, Eye, FlaskConical, Hand, PawPrint, Shield, Skull, Vote } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../../../kernel/i18n";
import { Avatar } from "../../../kernel/ui/Avatar";
import { taskPrompt, type ActionKind, type Player, type Task } from "../domain/Werewolf";

type PickTask = Extract<Task, { kind: "bite" | "guard" | "see" | "vote" | "witch" }>;

/** Whether this turn asks the player to pick someone (or, for the witch, to decide), and has not yet. */
export function wantsPick(task: Task): task is PickTask {
  switch (task.kind) {
    case "bite": case "guard": case "see": return !task.chosen;
    case "vote": return task.chosen === undefined;
    case "witch": return !task.done && task.wolvesDone;
    default: return false;
  }
}

const verbs: Record<"bite" | "guard" | "see" | "vote" | "poison", (name: string) => string> = {
  bite: name => t("Cắn {0}", name),
  guard: name => t("Che chở {0}", name),
  see: name => t("Soi {0}", name),
  vote: name => t("Treo cổ {0}", name),
  poison: name => t("Đầu độc {0}", name),
};
const icons = { bite: PawPrint, guard: Shield, see: Eye, vote: Vote, witch: FlaskConical } as const;

/**
 * The choice of a turn, lifted above the table: a sheet that rises from the bottom of a phone (a card in
 * the middle of a wide screen) over a dimmed page, with the people who may be chosen, large. A tap picks
 * someone, a second button says what will happen and does it; the sheet then sinks away. "Để sau" lowers
 * it to a button at the foot of the screen, and the seats on the page still work as before.
 */
export function TargetSheet({ task, turnKey, pending, onAct }: {
  task: Task; turnKey: string; pending: boolean; onAct(kind: ActionKind, target: string | null): void;
}) {
  const needed = wantsPick(task);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  // A new turn that asks for a choice brings the sheet up by itself, once.
  useEffect(() => {
    setPicked(null);
    if (needed && dismissed !== turnKey) setOpen(true);
    if (!needed) setOpen(false);
  }, [needed, turnKey]);

  if (!needed && !open) return null;
  const kind = task.kind as PickTask["kind"];
  const Icon = icons[kind];
  const targets: Player[] = needed && "targets" in task ? task.targets : [];
  const witch = task.kind === "witch" ? task : null;
  const pickable = !witch || witch.canPoison;
  const chosen = targets.find(player => player.userId === picked);
  const verb = witch ? "poison" : kind as Exclude<PickTask["kind"], "witch">;

  const act = (action: ActionKind, target: string | null) => { onAct(action, target); setOpen(false); };
  const later = () => { setDismissed(turnKey); setOpen(false); };

  return <>
    {needed && !open && <button type="button" onClick={() => setOpen(true)} className="ww-sheet-reopen pressable">
      <Hand size={18} aria-hidden /> {witch ? t("Quyết định đêm nay") : t("Chọn người")}
    </button>}
    <Dialog.Root open={open} onOpenChange={value => value ? setOpen(true) : later()}>
      <Dialog.Portal>
        <Dialog.Overlay className="ww-sheet-overlay" />
        <Dialog.Content className="ww-sheet" data-task={kind} aria-describedby={undefined}
          // The sheet itself takes the focus, so no button wears a ring the moment it rises; Tab goes on from there.
          onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus({ preventScroll: true }); }}>
          <span className="ww-sheet-grip" aria-hidden />
          <div className="flex items-start gap-3">
            <span className="ww-task-badge" data-active aria-hidden><Icon size={20} strokeWidth={2.25} /></span>
            <Dialog.Title className="min-w-0 flex-1 text-lg font-black leading-6">{taskPrompt(task)}</Dialog.Title>
            <button type="button" onClick={later} className="ww-sheet-later"><ChevronDown size={16} aria-hidden /> {t("Để sau")}</button>
          </div>

          {witch && <div className="mt-3 flex flex-wrap gap-2">
            {witch.canHeal && witch.victim && <button type="button" disabled={pending} onClick={() => act("heal", witch.victim!.userId)} className="ww-sheet-action" data-tone="ok">
              <FlaskConical size={17} aria-hidden /> {t("Cứu {0}", witch.victim.name)}</button>}
            <button type="button" disabled={pending} onClick={() => act("skip_potion", null)} className="ww-sheet-action">{t("Không dùng bình nào")}</button>
          </div>}

          {pickable && targets.length > 0 && <>
            {witch && <p className="mt-4 text-sm font-bold">{t("Hoặc dùng bình độc:")}</p>}
            <div className="ww-sheet-people" role="radiogroup" aria-label={t("Người có thể chọn")}>
              {targets.map((player, index) => <div key={player.userId} className="ww-sheet-slot" style={{ animationDelay: `${60 + index * 35}ms` }}>
                <button type="button" role="radio" aria-checked={picked === player.userId} onClick={() => setPicked(picked === player.userId ? null : player.userId)} className="ww-sheet-person">
                  <span className="relative">
                    <Avatar name={player.name} src={player.avatarUrl} className="ww-sheet-face" />
                    {picked === player.userId && <span className="ww-sheet-tick" aria-hidden><Check size={14} strokeWidth={3} /></span>}
                  </span>
                  <span className="max-w-full truncate text-sm font-bold">{player.name}</span>
                </button>
              </div>)}
              {kind === "vote" && <div className="ww-sheet-slot" style={{ animationDelay: `${60 + targets.length * 35}ms` }}>
                <button type="button" disabled={pending} onClick={() => act("vote", null)} className="ww-sheet-person" data-none>
                  <span className="ww-sheet-face grid place-items-center bg-[var(--soft)] text-[var(--muted)]"><Skull size={20} aria-hidden /></span>
                  <span className="text-sm font-bold">{t("Không ai")}</span>
                </button>
              </div>}
            </div>
            <button type="button" disabled={pending || !chosen} onClick={() => chosen && act(witch ? "poison" : kind as ActionKind, chosen.userId)}
              className="ww-sheet-confirm" data-tone={verb === "poison" || verb === "bite" || verb === "vote" ? "danger" : undefined}>
              {chosen ? verbs[verb](chosen.name) : t("Chạm một người để chọn")}
            </button>
          </>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
