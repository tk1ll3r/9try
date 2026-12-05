import { t } from "./i18n";
// Short codes raised by the SQL functions, and what to show for them.
const known: [code: string, text: string][] = [
  ["user not found", t("Không tìm thấy username này.")],
  ["friendship already exists", t("Hai bạn đã có một trạng thái kết nối.")],
  ["request unavailable", t("Không gửi được lời mời tới người này.")],
  ["invite unavailable", t("Chỉ mời được bạn bè hoặc thành viên của nhóm gắn với hoạt động.")],
  ["no valid recipients", t("Chỉ chia sẻ được với bạn bè đã kết nối.")],
  ["capacity reached", t("Hoạt động vừa đủ số người tham gia.")],
  ["transfer ownership of groups", t("Bạn đang là chủ nhóm có thành viên khác. Hãy chuyển quyền chủ nhóm trước khi xóa tài khoản.")],
  ["profiles_username", t("Username này đã có người dùng. Hãy chọn username khác.")],
  ["transfer ownership first", t("Hãy chuyển quyền chủ nhóm cho người khác trước.")],
  ["availability not shared", t("Người này chưa chia sẻ trạng thái bận/rảnh với bạn.")],
  ["own invite", t("Đây là liên kết của chính bạn. Hãy gửi nó cho người bạn muốn kết bạn.")],
  ["invite not found", t("Liên kết không còn hiệu lực. Hãy xin một liên kết mới.")],
  ["link unavailable", t("Liên kết này không dùng được.")],
  ["not a participant", t("Bạn không ở trong cuộc trò chuyện này.")],
  ["conversation closed", t("Cuộc trò chuyện này đã đóng, không gửi thêm được.")],
  ["room unavailable", t("Phòng này không mở được cho bạn.")],
  ["removed from room", t("Người mở phòng đã mời bạn ra khỏi phòng này.")],
  ["not friends", t("Chỉ ghim được người đã là bạn của bạn.")],
  ["invalid activity mode or duration", t("Hoạt động hoặc thời hạn này không dùng được.")],
  ["custom mode name already exists", t("Tên mode này đã được bạn dùng.")],
  ["invalid custom mode", t("Thông tin mode chưa hợp lệ. Hãy chọn tên, biểu tượng và màu khác.")],
  ["request already sent", t("Bạn đã hỏi rồi. Hãy chờ người này trả lời.")],
  ["request too soon", t("Người này vừa từ chối. Bạn có thể hỏi lại sau một tuần.")],
  ["too many requests", t("Bạn đã hỏi quá nhiều lần hôm nay. Hãy thử lại vào ngày mai.")],
  ["request not found", t("Yêu cầu này không còn chờ trả lời.")],
  ["invalid sharing choice", t("Lựa chọn chia sẻ này không dùng được. Hãy kiểm tra khoảng ngày.")],
  ["schedule not shared", t("Người này chưa cho bạn xem lịch.")],
  ["feature not granted", t("Tài khoản này không có tính năng này.")],
  ["house reserve limit reached", t("Ngân quỹ chưa đủ bảo đảm mức cược này. Hãy giảm số xu cược.")],
  ["not enough coins", t("Ví của bạn không đủ xu cho mức cược này.")],
  ["betting is closed", t("Cược trận này đã khóa.")],
  ["match has a result", t("Trận này đã chốt kết quả, không thể cược nữa.")],
  ["a request is already pending", t("Bạn đang có yêu cầu nhận xu chờ admin xử lý.")],
  ["bet market already settled", t("Cược trận này đã thanh toán; không thể đổi kết quả.")],
  ["a dependent match already settled its bets", t("Trận sau đã thanh toán cược; không thể sửa nhánh ảnh hưởng đến trận đó.")],
  ["split does not add up", t("Các phần cộng lại phải bằng số tiền đã chi.")],
  ["invalid split", t("Cách chia này không dùng được.")],
  ["invalid amount", t("Số tiền này không dùng được.")],
  ["expense changed elsewhere", t("Khoản chi này vừa được sửa ở nơi khác. Hãy mở lại rồi sửa.")],
  ["expense not found", t("Không tìm thấy khoản này trong sổ.")],
  ["not in this expense book", t("Mục này không thuộc sổ của bạn.")],
  ["expense book not found", t("Không mở được sổ này. Có thể bạn không còn ở trong sổ.")],
  ["book is read only", t("Bạn chỉ xem được sổ này, không nhập hay sửa được.")],
  ["not your entry", t("Khoản này do người khác ghi. Chỉ người ghi và chủ sổ sửa hay xóa được.")],
  ["invalid book name", t("Hãy đặt tên cho sổ.")],
  ["not in this group", t("Bạn không ở trong nhóm này.")],
  ["group already has a book", t("Nhóm này đã có một sổ chi tiêu.")],
  ["book invite unavailable", t("Chỉ mời được người đã là bạn của bạn vào sổ.")],
  ["already in this book", t("Người này đã ở trong sổ.")],
  ["invitation not found", t("Lời mời này không còn hiệu lực.")],
  ["message not found", t("Tin nhắn này không còn, hoặc không phải của bạn để thay đổi.")],
  ["too late to edit", t("Tin nhắn chỉ sửa được trong 15 phút sau khi gửi.")],
  ["invalid message", t("Tin nhắn trống hoặc quá dài.")],
  ["invalid attachment", t("Ảnh đính kèm chưa được tải lên đúng cách. Hãy thử gửi lại.")],
  ["invalid card", t("Mục đính kèm này không gửi được.")],
  ["invalid reaction", t("Cảm xúc này không dùng được.")],
  ["photo not uploaded", t("Ảnh chưa được tải lên. Hãy thử đăng lại.")],
  ["viewer not a friend", t("Chỉ gửi ảnh được cho người đã là bạn của bạn.")],
  ["group unavailable", t("Nhóm này không còn hoặc bạn không còn ở trong nhóm.")],
  ["invalid nickname", t("Biệt danh tối đa 40 ký tự.")],
  ["invalid audience", t("Ảnh chỉ dành cho một nhóm hoặc cho những người được chọn, không cả hai.")],
  ["relationship person must see the photo", t("Người có nhãn quan hệ phải nằm trong số người xem ảnh.")],
  ["photo not found", t("Ảnh này không còn nữa.")],
  ["cannot repost", t("Bài và ảnh của chính mình không đăng lại được.")],
  ["too many reposts", t("Bạn đã đăng lại 30 lần trong 24 giờ qua.")],
  // The Home feed.
  ["post not found", t("Bài viết này không còn, hoặc không dành cho bạn.")],
  ["post is empty", t("Bài viết cần có chữ, ảnh hoặc nhạc.")],
  ["post too long", t("Bài viết dài quá 1.000 ký tự.")],
  ["too many posts", t("Bạn đã đăng 30 bài trong 24 giờ qua. Hãy thử lại sau.")],
  ["invalid music", t("Bài nhạc này không gắn được. Hãy chọn bài khác.")],
  ["comment not found", t("Bình luận này không còn nữa.")],
  ["comment is empty", t("Bình luận đang trống.")],
  ["comment too long", t("Bình luận dài quá 500 ký tự.")],
  ["too many comments", t("Bạn đã bình luận quá nhiều trong 24 giờ qua. Hãy thử lại sau.")],
  ["too many events", t("Mỗi lần nhập được tối đa 1.000 sự kiện.")],
  ["invalid import", t("Có một sự kiện trong file không lưu được, nên chưa có gì được nhập. Hãy xuất lại file rồi thử lần nữa.")],
  ["bet already placed", t("Bạn đã cược trận này; cược không đổi được.")],
  ["match already started", t("Trận đã bắt đầu.")],
  ["match cannot start", t("Trận này không bắt đầu được nữa.")],
  ["match is not live", t("Trận chưa bắt đầu.")],
  ["choose a different member", t("Hãy chọn một thành viên khác.")],
  ["amount must be 1 to 10000", t("Số xu từ 1 đến 10.000.")],
  ["too many coin asks", t("Hôm nay bạn đã xin xu nhiều lần. Mai thử lại nhé.")],
  ["coin request not found", t("Yêu cầu xu này không còn.")],
  ["content not found", t("Nội dung này không còn.")],
  ["content already exists", t("Mã nội dung này đã có.")],
  ["invalid content", t("Tên hoặc mã nội dung chưa hợp lệ.")],
  ["athlete not found", t("Không tìm thấy vận động viên này.")],
  ["invalid name", t("Tên chưa hợp lệ.")],
  ["invalid bet", t("Cược chưa hợp lệ.")],
  ["invalid match", t("Không có trận này.")],
  ["voting is closed", t("Trận đã bắt đầu, không dự đoán được nữa.")],
  ["invalid meditation length", t("Thời lượng thiền từ 1 đến 120 phút.")],
  ["too many meditation sessions", t("Bạn đã bắt đầu quá nhiều phiên trong một giờ.")],
  ["session not found", t("Phiên thiền này đã kết thúc.")],
  ["relationship unchanged", t("Đây đang là quan hệ của hai bạn.")],
  ["relationship not found", t("Hai bạn không còn quan hệ này.")],
  ["invalid relationship", t("Kiểu quan hệ này không dùng được.")],
  ["group not found", t("Không có nhóm này hoặc bạn không ở trong nhóm.")],
  ["already named", t("Bạn đã có pháp danh.")],
  ["not eligible", t("Cần đủ 2 giờ thiền để nhận pháp danh.")],
  ["name taken", t("Pháp danh này vừa có người chọn. Hãy chọn tên khác.")],
  ["invalid dharma name", t("Pháp danh gồm 1 đến 3 chữ sau \"Thích\", mỗi chữ chỉ có chữ cái.")],
  ["dharma name not allowed", t("Pháp danh này không dùng được. Hãy đặt tên khác.")],
  ["invalid board", t("Bảng xếp hạng này không có.")],
  ["lock betting before result", t("Khóa cược trước khi chốt kết quả trận có cược.")],
  // The public channel and pins.
  ["slow down", t("Bạn gửi hơi nhanh. Chờ vài giây rồi gửi tiếp nhé.")],
  ["daily upload limit", t("Hôm nay bạn đã đăng 30 ảnh, mức tối đa của một ngày. Mai đăng tiếp nhé.")],
  ["challenge overlaps", t("Đã có một mùa thử thách trong những ngày này.")],
  ["invalid challenge", t("Ngày bắt đầu phải từ hôm nay tới 60 ngày nữa.")],
  ["public chat muted", t("Bạn đang bị tạm khóa gửi tin ở Kênh chung. Bạn vẫn nhắn riêng và nhắn nhóm được.")],
  ["public chat locked", t("Kênh chung đang tạm khóa gửi tin để bảo trì. Bạn vẫn nhắn riêng và nhắn nhóm bình thường.")],
  ["username required for public chat", t("Hãy đặt @username trong Hồ sơ trước khi nhắn ở Kênh chung.")],
  ["public chat slow mode", t("Kênh chung đang bật chế độ chậm. Chờ vài giây rồi gửi tin tiếp nhé.")],
  ["invalid runtime config", t("Cấu hình vận hành chưa hợp lệ. Kiểm tra lại tiêu đề, đường dẫn và chế độ.")],
  ["invalid bulk action", t("Thao tác hàng loạt này không được hỗ trợ.")],
  ["too many targets", t("Chỉ chọn tối đa 100 tài khoản mỗi lần thao tác hàng loạt.")],
  ["no targets selected", t("Hãy chọn ít nhất một thành viên trước khi thực hiện.")],
  ["report limit reached", t("Bạn đã gửi nhiều báo cáo hôm nay. Hãy thử lại vào ngày mai.")],
  ["report target not found", t("Nội dung này không còn để báo cáo.")],
  // The admin's pages (0123).
  ["content not found", t("Không còn nội dung này, hoặc đây không phải chỗ mọi người cùng đọc.")],
  ["invalid content", t("Loại nội dung này không gỡ được ở đây.")],
  ["broadcast limit reached", t("Hôm nay đã gửi đủ 3 thông báo cho mọi người. Mai gửi tiếp nhé.")],
  ["invalid broadcast", t("Thông báo cần tiêu đề từ 2 tới 80 ký tự, nội dung tối đa 200 ký tự, và một trang trong app bắt đầu bằng /.")],
  ["challenge not found", t("Không còn mùa thử thách này.")],
  ["challenge already started", t("Mùa thử thách đã bắt đầu, không hủy được nữa.")],
  ["invalid filter", t("Bộ lọc này không dùng được.")],
  ["invalid mute", t("Thời gian tắt tiếng không hợp lệ.")],
  ["account not found", t("Không có tài khoản này.")],
  // Account operations from /admin (0124).
  ["a reason of 3 to 300 characters is required", t("Hãy ghi lý do, từ 3 tới 300 ký tự.")],
  ["not on your own account", t("Không làm được việc này với tài khoản của chính bạn.")],
  ["remove the admin role first", t("Thu quyền admin của người này trước.")],
  ["invalid suspension", t("Thời hạn khóa không hợp lệ.")],
  ["username already taken", t("@username này đã có người dùng.")],
  ["the profile values are not allowed", t("Tên hoặc @username không hợp lệ: quá dài hoặc sai dạng.")],
  ["unknown feature", t("Không có quyền này.")],
  ["an admin cannot remove their own admin role", t("Bạn không tự thu quyền admin của mình được.")],
  ["the last admin cannot be removed", t("Đây là admin cuối cùng; hãy cấp quyền cho người khác trước.")],
  ["invalid purge", t("Chọn khoảng từ 1 tới 90 ngày.")],
  ["invalid notice", t("Lời nhắc cần tiêu đề 2–80 ký tự và nội dung tối đa 300 ký tự.")],
  ["notice limit reached", t("Hôm nay đã gửi 5 lời nhắc cho người này.")],
  ["unknown account action", t("Thao tác này không có.")],
  ["confirmation does not match", t("Chữ xác nhận không khớp @username của người này.")],
  ["invalid period", t("Chỉ xem được 7, 30 hoặc 90 ngày.")],
  ["invalid request", t("Yêu cầu chưa đủ thông tin.")],
  ["invalid report", t("Báo cáo này chưa hợp lệ. Hãy chọn một lý do.")],
  ["not allowed to pin", t("Bạn không ghim được tin nhắn ở đây.")],
  ["too many pins", t("Mỗi cuộc trò chuyện ghim được tối đa 10 tin.")],
  ["too many feed pins", t("Bạn đã ghim đủ số bài: tối đa 5 bài cho mình, 3 bài cho mọi người. Bỏ ghim một bài trước.")],
  // Unified /admin powers (0126).
  ["crypto_admin role required", t("Chỉ tài khoản có vai trò crypto_admin mới đổi được vai trò bảo mật.")],
  ["other account not found", t("Không tìm thấy tài khoản bạn cần kết nối.")],
  ["one of the two accounts blocks the other; remove the block first", t("Một trong hai tài khoản đang chặn nhau. Hãy gỡ chặn trước khi thêm bạn.")],
  ["public channel not found", t("Không tìm thấy Kênh chung để đăng thông báo.")],
  ["unknown security role", t("Vai trò bảo mật này không hợp lệ.")],
  ["cannot remove your own crypto_admin role", t("Bạn không tự thu vai trò crypto_admin của chính mình được.")],
  ["the last crypto_admin cannot be removed", t("Đây là crypto_admin cuối cùng; hãy cấp cho người khác trước.")],
  // CryptoTrust gateway protection on /admin (0127).
  ["cannot delete account with audit history", t("Tài khoản này đã có dấu vết trong nhật ký kiểm toán nên không thể xóa cứng; hãy dùng khóa tài khoản để giữ nguyên chuỗi băm.")],
  ["gateway attestation missing", t("Yêu cầu quản trị phải đi qua cổng CryptoTrust được xác thực.")],
  ["session expired", t("Phiên quản trị bảo mật đã hết hạn hoặc bị thu hồi. Hãy tải lại hoặc đăng nhập lại.")],
  ["policy_denied", t("Tài khoản không có quyền thực hiện lệnh quản trị này qua cổng CryptoTrust.")],
  ["admin_role_required", t("Tài khoản này không có quyền quản trị trên cổng CryptoTrust.")],
  ["This address is blocked", t("Địa chỉ tạm thời bị khóa bởi lớp bảo vệ cổng CryptoTrust. Hãy thử lại sau ít phút.")],
  ["Too many requests. Try again shortly.", t("Bạn gửi quá nhiều lệnh quản trị trong thời gian ngắn. Hãy chờ vài giây rồi thử lại.")],
  // Two-person approval & SOC review (0129).
  ["approval_required", t("Thao tác này cần yêu cầu duyệt hai người trên CryptoTrust trước khi thực hiện.")],
  ["approval_self", t("Bạn không thể tự duyệt yêu cầu của chính mình khi đang có Admin Crypto khác.")],
  ["approval_wait", t("Bạn là Admin Crypto duy nhất; hãy chờ đủ 30 phút kể từ lúc gửi trước khi tự duyệt.")],
  ["approval_expired", t("Yêu cầu duyệt này đã hết hạn; hãy gửi một yêu cầu mới.")],
  ["invalid review transition", t("Trạng thái soát này không thể chuyển trực tiếp như vậy.")],
  ["crypto_approvals_open_uniq", t("Đã có một yêu cầu duyệt đang mở cho đối tượng này.")],
  ["key_retire_approval_not_needed", t("Chỉ khóa đang trong cửa sổ xác minh mới cần yêu cầu thu hồi sớm.")],
  // What the Supabase client says when a server function cannot be called, or refuses without a reason.
  // A function that is not deployed looks like a lost connection to a browser: its preflight request fails.
  ["Failed to send a request to the Edge Function", t("Chưa gọi được máy chủ cho việc này. Kiểm tra mạng rồi thử lại. Nếu vẫn không được, tính năng này chưa được bật trên máy chủ.")],
  ["Edge Function returned a non-2xx status code", t("Máy chủ chưa làm được việc này. Hãy thử lại sau.")],
];

// What a server function answers when it refuses, word for word. These are plain words that could be
// part of some other message, so they count only when they are the whole message.
const refusals: Record<string, string> = {
  "push not configured": t("Máy chủ chưa có khóa để gửi thông báo đẩy."),
  "unauthorized": t("Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại."),
  "server not configured": t("Máy chủ chưa làm được việc này. Hãy thử lại sau."),
  "account deletion failed": t("Máy chủ chưa làm được việc này. Hãy thử lại sau."),
  "temporarily unavailable": t("Máy chủ chưa làm được việc này. Hãy thử lại sau."),
};

// The database answers with these codes when a function, table or column of a newer migration is missing.
const serverTooOld = ["PGRST202", "PGRST204", "PGRST205", "42883", "42P01", "42703"];

/** Codes of a feature that loads later (a game), added when its screens load. They keep the first screen small. */
export function addErrorTexts(entries: readonly [code: string, text: string][]): void {
  for (const entry of entries) if (!known.some(([code]) => code === entry[0])) known.push(entry);
}

/** Text to show for a failed operation. Supabase errors can be plain objects with a `message`. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "code" in error && serverTooOld.includes(String(error.code))) {
    return t("Tính năng này chưa dùng được vì máy chủ chưa được cập nhật.");
  }
  const text = error instanceof Error ? error.message
    : error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message
    : "";
  return refusals[text] ?? known.find(([code]) => text.includes(code))?.[1] ?? (text || fallback);
}

/** A rule of the app was broken. `message` is ready to show; `code` is for code that reacts to it. */
export class DomainError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "DomainError";
  }
}
