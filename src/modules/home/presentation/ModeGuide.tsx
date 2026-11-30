import { AtSign, Bell, BookOpen, Camera, Clock3, Coffee, Flower2, Gamepad2, Heart, HeartHandshake, Image, Newspaper, Radio, Sparkles, UserRoundCheck, Users } from "lucide-react";
import { Suspense } from "react";
import { t } from "../../../kernel/i18n";
import { GuideSheet } from "../../../kernel/ui/GuideSheet";
import { QuickProfileSetup } from "../../identity";
import { QuickPushSetup } from "../../notifications";

/** The guide of the Mode screen, on a person's first visits or opened manually from the quick-setup banner. */
export default function ModeGuide({ initialStep = 0, manual = false, onClose }: {
  initialStep?: number;
  manual?: boolean;
  onClose?: () => void;
}) {
  return <GuideSheet guide="mode" label={t("Mode")} initialStep={initialStep} manual={manual} onClose={onClose} steps={[
    { icon: Radio, hue: "#d62872", orbit: [BookOpen, Coffee, Gamepad2, Sparkles],
      title: t("Chào bạn đến với Mode"), body: t("Nơi bạn và bạn bè cho nhau biết mình đang làm gì, ngay lúc này. Không cần nhắn tin hỏi \"đang làm gì đó?\".") },
    { icon: Clock3, hue: "#f59e0b", orbit: [BookOpen, Coffee, Gamepad2],
      title: t("Bật mode của bạn"), body: t("Chạm một hoạt động ở chân khung ảnh: học bài, cà phê, chơi game… Bạn bè thấy ngay, và mode tự tắt khi hết giờ.") },
    { icon: Camera, hue: "#8b5cf6", orbit: [Image, Heart, Sparkles],
      title: t("Ảnh trong 24 giờ"), body: t("Khung lớn ở giữa là ảnh trong ngày của mọi người. Đăng một tấm để bạn bè thấy bạn đang ở đâu; ảnh tự ẩn sau 24 giờ.") },
    { icon: Users, hue: "#0ea5e9", orbit: [Newspaper, HeartHandshake, Flower2],
      title: t("Bạn bè, Bảng tin và Thiền"), body: t("Hàng trên cùng là bạn bè đang bật mode. Kéo xuống để đọc Bảng tin. Hai nút góc trên mở Quan hệ để kết bạn và Thiền để ngồi thiền cùng mọi người.") },
    { icon: UserRoundCheck, hue: "#10b981", orbit: [AtSign, Camera, Bell, Sparkles], compactArt: true,
      title: t("Hoàn thiện hồ sơ & thông báo"),
      body: t("Đặt username để bạn bè tìm thấy bạn, thêm ảnh đại diện và bật thông báo để không lỡ tin nhắn hay khoảnh khắc mới."),
      content: close => (
        <div className="space-y-2.5">
          <Suspense fallback={<div role="status" aria-label={t("Đang tải…")} className="space-y-2"><div className="skeleton h-16 !rounded-2xl" /><div className="skeleton h-20 !rounded-2xl" /></div>}>
            <QuickProfileSetup onNavigate={close} />
          </Suspense>
          <Suspense fallback={<div className="skeleton h-16 !rounded-2xl" />}>
            <QuickPushSetup onNavigate={close} />
          </Suspense>
        </div>
      ) },
  ]} />;
}
