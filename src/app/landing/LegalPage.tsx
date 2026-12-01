import { ArrowLeft } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { t } from "../../kernel/i18n";

interface Section { title: string; text?: string[]; items?: string[] }

const contact = "privacy@gnouht.space";

function privacy(): Section[] {
  return [
    { title: t("Ai chịu trách nhiệm"), text: [
      t("Gnouht Together là ứng dụng miễn phí, không quảng cáo, do một nhóm sinh viên làm và vận hành. Đội ngũ Gnouht Together là bên kiểm soát và xử lý dữ liệu cá nhân của bạn theo Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân."),
      t("Liên hệ về dữ liệu cá nhân: {0}, hoặc mục Góp ý trong ứng dụng.", contact),
    ] },
    { title: t("Chúng tôi lưu những gì"), items: [
      t("Tài khoản: email, và tên cùng ảnh từ Google nếu bạn đăng nhập bằng Google."),
      t("Hồ sơ: tên hiển thị, username, ảnh đại diện, giới thiệu, múi giờ."),
      t("Những gì bạn tạo: mode, khoảnh khắc, bài viết, bình luận, cảm xúc, tin nhắn và ảnh, sự kiện và thời khóa biểu, điều ước, phiên thiền và tập trung."),
      t("Kết nối: bạn bè, nhóm, người bạn ghim hoặc chặn."),
      t("Thiết bị: địa chỉ nhận thông báo đẩy và tên trình duyệt của từng máy bạn bật thông báo; những ngày bạn mở ứng dụng; báo lỗi kỹ thuật (loại lỗi, màn hình, trình duyệt), không kèm nội dung bạn viết."),
      t("Báo cáo: những gì bạn báo cáo và lý do, để quản trị viên xem xét."),
      t("Trang giới thiệu: số lượt xem. Địa chỉ IP chỉ được băm kèm một khóa bí mật để không đếm trùng trong 30 phút, không bao giờ lưu nguyên."),
    ] },
    { title: t("Dùng để làm gì"), text: [
      t("Để ứng dụng chạy: cho bạn bè thấy những gì bạn chọn chia sẻ, gửi tin nhắn và thông báo bạn đã bật, giữ chuỗi ngày và thời gian thiền. Để giữ an toàn: xử lý báo cáo, chặn spam. Để sửa lỗi và biết ứng dụng được dùng ra sao: số liệu gộp."),
      t("Quản trị viên thấy thông tin tài khoản (email, tên, @username) và số đếm của từng người (ngày tham gia, lần mở ứng dụng gần nhất, số ảnh, tin nhắn, bài viết, phút thiền) để hỗ trợ và giữ an toàn. Họ không thấy tin nhắn riêng, khoảnh khắc hay bài viết chỉ chia sẻ với bạn bè, trừ phần bị báo cáo. Ở Kênh chung và Cây Điều Ước, họ đọc như mọi người; điều ước ẩn danh chỉ ẩn tên với người khác, quản trị viên vẫn thấy người viết khi xử lý vi phạm."),
      t("Thỉnh thoảng quản trị viên gửi một “Thông báo từ Gnouht” tới mọi người. Bạn tắt thông báo đẩy của loại này được trong Cài đặt."),
      t("Chúng tôi không bán dữ liệu, không dùng dữ liệu để quảng cáo, và không đưa cho ai ngoài các nhà cung cấp hạ tầng dưới đây."),
    ] },
    { title: t("Lưu ở đâu, ai xử lý cùng"), items: [
      t("Supabase: cơ sở dữ liệu và đăng nhập."),
      t("Cloudflare: lưu ảnh và phân phối ứng dụng."),
      t("Dịch vụ thông báo của trình duyệt (Google, Apple, Mozilla, Microsoft): chỉ nhận nội dung từng thông báo đẩy. Bạn có thể ẩn nội dung trên màn hình khóa trong Cài đặt."),
      t("Spotify, Deezer, Audius: chỉ khi bạn tìm hoặc phát một bài hát."),
      t("Máy chủ của các nhà cung cấp này có thể đặt ngoài Việt Nam."),
    ] },
    { title: t("Giữ trong bao lâu"), items: [
      t("Khoảnh khắc hiện cho bạn bè trong 24 giờ, sau đó chỉ còn trong kho của bạn."),
      t("Tin nhắn, bài viết, sự kiện: tới khi bạn xóa chúng hoặc xóa tài khoản."),
      t("Ngày mở ứng dụng: 400 ngày. Báo lỗi kỹ thuật: 30 ngày."),
      t("Khi bạn xóa tài khoản, dữ liệu của bạn bị xóa khỏi máy chủ; ảnh trong kho lưu trữ được dọn trong vòng vài giờ."),
    ] },
    { title: t("Quyền của bạn"), items: [
      t("Xem và sửa thông tin của bạn trong Hồ sơ và Cài đặt."),
      t("Tải toàn bộ dữ liệu của bạn về, và xóa tài khoản, trong Cài đặt."),
      t("Rút lại sự đồng ý bất cứ lúc nào: tắt thông báo, ẩn mình khỏi bảng xếp hạng, xóa những gì đã đăng, chặn một người."),
      t("Hỏi, yêu cầu hoặc khiếu nại về dữ liệu cá nhân qua {0}. Chúng tôi trả lời trong vòng 72 giờ.", contact),
    ] },
    { title: t("Tuổi"), text: [t("Ứng dụng dành cho người từ 16 tuổi. Người dưới 16 tuổi cần cha mẹ hoặc người giám hộ đồng ý trước khi dùng.")] },
  ];
}

function terms(): Section[] {
  return [
    { title: t("Khi bạn dùng Gnouht Together"), text: [t("Bạn đồng ý với những điều dưới đây và với Chính sách quyền riêng tư. Ứng dụng miễn phí, và có thể thay đổi, tạm dừng hoặc ngừng một tính năng bất cứ lúc nào.")] },
    { title: t("Tài khoản"), items: [
      t("Mỗi người một tài khoản, bằng email hoặc Google của chính mình. Bạn từ 16 tuổi, hoặc có cha mẹ hay người giám hộ đồng ý."),
      t("Bạn giữ an toàn cho thiết bị và email đăng nhập của mình."),
    ] },
    { title: t("Ứng xử, nhất là ở Kênh chung, Cây Điều Ước và Bảng tin"), items: [
      t("Không quấy rối, đe dọa, bắt nạt hay nói lời thù ghét."),
      t("Không spam, quảng cáo, lừa đảo, hay rủ người khác ra khỏi ứng dụng để bán hàng."),
      t("Không đăng nội dung khiêu dâm, bạo lực, hay trái pháp luật Việt Nam."),
      t("Không mạo danh người khác, không đăng thông tin riêng hay ảnh của người khác khi họ chưa đồng ý."),
    ] },
    { title: t("Báo cáo và xử lý"), text: [
      t("Thấy nội dung không ổn, hãy chạm Báo cáo trên tin nhắn ở Kênh chung, trên điều ước hoặc trên bài viết. Quản trị viên có thể gỡ nội dung, tạm khóa gửi tin ở Kênh chung, sửa tên hoặc @username vi phạm, gửi lời nhắc, khóa tài khoản, hoặc xóa tài khoản vi phạm nghiêm trọng. Mỗi việc như vậy đều được ghi lại kèm lý do."),
    ] },
    { title: t("Nội dung của bạn"), text: [t("Những gì bạn đăng vẫn là của bạn. Bạn cho phép ứng dụng lưu và hiện chúng cho những người bạn chọn, và chỉ để làm điều đó.")] },
    { title: t("Trách nhiệm"), text: [t("Ứng dụng được cung cấp như hiện có, không cam kết luôn chạy liên tục hay không có lỗi. Mỗi người chịu trách nhiệm về những gì mình đăng.")] },
    { title: t("Rời đi"), text: [t("Bạn có thể xóa tài khoản bất cứ lúc nào trong Cài đặt. Liên hệ: {0}.", contact)] },
  ];
}

/** /privacy and /terms: plain pages, open to anyone, signed in or not, linked from the landing page, sign-in and Settings. */
export default function LegalPage({ page }: { page: "privacy" | "terms" }) {
  const title = page === "privacy" ? t("Chính sách quyền riêng tư") : t("Điều khoản sử dụng");
  const sections = page === "privacy" ? privacy() : terms();
  useEffect(() => {
    const before = document.title;
    document.title = `${title} · Gnouht Together`;
    window.scrollTo(0, 0);
    return () => { document.title = before; };
  }, [title]);

  return <div className="min-h-dvh bg-[var(--paper)] text-[var(--ink)]">
    <header className="glass sticky top-0 z-30 border-b border-[var(--glass-line)]">
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-2">
        <Link to="/" className="pressable inline-flex min-h-11 items-center gap-2 rounded-2xl px-2 font-black tracking-tight hover:bg-[var(--soft)]">
          <ArrowLeft size={18} aria-hidden="true" /><img src="/icon.svg" alt="" width={28} height={28} className="size-7 rounded-lg" /> Gnouht Together
        </Link>
      </div>
    </header>
    <main className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <h1 className="text-3xl font-black tracking-[-.04em] sm:text-4xl">{title}</h1>
      <p className="mt-2 text-sm text-[var(--muted)]">{t("Cập nhật ngày {0}", "30/11/2026")}</p>
      {sections.map(section => <section key={section.title} className="mt-8">
        <h2 className="text-xl font-black tracking-tight">{section.title}</h2>
        {section.text?.map(text => <p key={text} className="mt-2 leading-7 text-[var(--ink)]">{text}</p>)}
        {section.items && <ul className="mt-2 list-disc space-y-1.5 pl-5 leading-7">{section.items.map(item => <li key={item}>{item}</li>)}</ul>}
      </section>)}
      <p className="mt-10 border-t border-[var(--border)] pt-6 text-sm">
        {page === "privacy"
          ? <Link to="/terms" className="inline-flex min-h-11 items-center font-semibold underline">{t("Điều khoản sử dụng")}</Link>
          : <Link to="/privacy" className="inline-flex min-h-11 items-center font-semibold underline">{t("Chính sách quyền riêng tư")}</Link>}
      </p>
    </main>
  </div>;
}
