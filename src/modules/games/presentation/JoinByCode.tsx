import { KeyRound, LogIn } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { Button } from "../../../kernel/ui/Button";
import { boardGamePath } from "../domain/CardGame";
import { tidyRoomCode } from "../domain/Werewolf";
import { useCardGames, useWerewolf } from "../repository";
import "./errors";

/**
 * A room code typed at the table ("MS-K7Q2PX", "TL-...", "UN-...", "MN-..."): the code says which game it is
 * and which room, the person is seated in it while waiting, and the room opens.
 */
export function JoinByCode() {
  const werewolf = useWerewolf();
  const cards = useCardGames();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const code = tidyRoomCode(typed);

  async function enter(event: FormEvent) {
    event.preventDefault();
    if (!code || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const room = await werewolf.findByCode(code);
      if (room.status === "lobby") {
        if (room.game === "werewolf") await werewolf.join(room.id).catch(() => undefined);
        else await cards.join(room.id).catch(() => undefined);
      }
      navigate(boardGamePath(room.game, room.id));
    } catch (cause) {
      setProblem(errorMessage(cause, t("Không tìm thấy phòng với mã này.")));
      setBusy(false);
    }
  }

  return <form onSubmit={event => void enter(event)} aria-label={t("Vào phòng bằng mã")} className="werewolf-code-form">
    <label className="block text-sm font-semibold" htmlFor="room-code"><KeyRound size={15} aria-hidden className="mr-1 inline align-[-2px]" />{t("Vào phòng bằng mã")}</label>
    <div className="mt-1.5 flex gap-2">
      <input id="room-code" className="field min-w-0 flex-1 font-mono text-lg font-bold uppercase tracking-[.12em]" value={typed} maxLength={12}
        onChange={event => { setTyped(event.target.value); setProblem(""); }} placeholder="TL / UN / MN / MS" autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go" />
      <Button type="submit" className="shrink-0" disabled={!code || busy}><LogIn size={17} /> {busy ? t("Đang vào…") : t("Vào")}</Button>
    </div>
    {problem && <p role="alert" className="mt-1.5 text-sm font-semibold text-[var(--danger)]">{problem}</p>}
  </form>;
}
