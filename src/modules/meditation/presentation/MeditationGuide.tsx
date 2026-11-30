import { BookOpen, Crown, Flower2, Leaf, Sparkles, Sun, Timer, Trophy, Users, Wind } from "lucide-react";
import { t } from "../../../kernel/i18n";
import { GuideSheet } from "../../../kernel/ui/GuideSheet";

/** The guide of the Thiền tab, on a person's first visits. */
export default function MeditationGuide() {
  return <GuideSheet guide="meditation" label={t("Thiền")} steps={[
    { icon: Flower2, hue: "#d62872", orbit: [Sun, Users, Sparkles],
      title: t("Một phòng thiền chung"), body: t("Mọi người cùng ngồi trong một phòng. Càng nhiều người đang thiền, hào quang giữa phòng càng sáng.") },
    { icon: Timer, hue: "#f59e0b", orbit: [Wind, BookOpen, Sun],
      title: t("Ngồi thiền hoặc tụng kinh"), body: t("Chọn hình thức, chọn thời lượng rồi bấm Vào thiền. Giữ app mở: rời đi quá 10 giây thì phiên tạm dừng.") },
    { icon: Crown, hue: "#8b5cf6", orbit: [Trophy, Sparkles, Sun],
      title: t("9 bậc tu tập"), body: t("Thời gian thiền cộng dồn đưa bạn lên bậc. Lên đủ bậc sẽ được chọn pháp danh, và có bảng xếp hạng mỗi ngày.") },
    { icon: Leaf, hue: "#10b981", orbit: [Sparkles, Users, Flower2],
      title: t("Chánh điện và Cây ước"), body: t("Xem ai đang hành trì trong Chánh điện. Đạt các mốc thiền để có lượt treo điều ước lên Cây Cổ Thụ.") },
  ]} />;
}
