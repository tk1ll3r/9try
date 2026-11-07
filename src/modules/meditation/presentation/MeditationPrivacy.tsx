import { useQueryClient } from "@tanstack/react-query";
import { t } from "../../../kernel/i18n";
import { useModule } from "../../../kernel/session";
import { Button } from "../../../kernel/ui/Button";
import { Card } from "../../../kernel/ui/Card";
import { useAction } from "../../../kernel/useAction";
import { meditationKey } from "../domain/Meditation";
import { meditationModule } from "../meditation.module";
import { useMeditationProfile } from "./useMeditation";

/** The board shows everyone's meditation time to the whole app; this is where a person hides theirs. */
export default function MeditationPrivacy() {
  const { repository } = useModule(meditationModule);
  const profile = useMeditationProfile();
  const queries = useQueryClient();
  const { run, pending, error } = useAction(meditationKey);
  const onBoard = profile.data?.onBoard ?? true;
  return <Card title={t("Thiền")}>
    <p className="text-sm leading-6 text-[var(--muted)]">{onBoard
      ? t("Thời gian thiền của bạn hiện trên bảng xếp hạng và bảng vinh danh của cả app. Bạn bè vẫn thấy bạn đang thiền qua Mode.")
      : t("Bạn đang ẩn khỏi bảng xếp hạng và bảng vinh danh. Chỉ bạn thấy thời gian của mình.")}</p>
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
    <Button variant={onBoard ? "ghost" : "secondary"} className="mt-3" disabled={pending || profile.isPending}
      onClick={() => run(() => repository.setOnBoard(!onBoard), () => void queries.invalidateQueries({ queryKey: meditationKey }))}>
      {onBoard ? t("Ẩn tôi khỏi bảng xếp hạng") : t("Hiện tôi trên bảng xếp hạng")}
    </Button>
  </Card>;
}
