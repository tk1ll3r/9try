import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { notificationsModule } from "../notifications.module";

/** The cache key every push screen reads its state under, so turning push on anywhere updates them all. */
export const pushKey = ["notifications", "push"] as const;

/**
 * The one way the app turns push on: the card that asks, the strip in the inbox, the guide's last step and
 * Settings all call `turnOn` from the tap itself. iPhone and iPad ask for the permission only in direct
 * answer to a tap, so nothing is awaited before `push.enable()` starts.
 */
export function useEnablePush(onDone?: () => void) {
  const { push } = useModule(notificationsModule);
  const queries = useQueryClient();
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState(false);
  const enable = useMutation({
    mutationFn: (job: () => Promise<void>) => job(),
    onSuccess: () => { setProblem(""); setDone(true); onDone?.(); },
    onError: cause => setProblem(errorMessage(cause, t("Chưa bật được thông báo. Hãy thử lại."))),
    onSettled: () => queries.invalidateQueries({ queryKey: pushKey }),
  });

  function turnOn() {
    if (enable.isPending) return;
    setProblem("");
    const job = push.enable();
    job.catch(() => undefined);
    enable.mutate(() => job);
  }

  return { turnOn, busy: enable.isPending, problem, done };
}
