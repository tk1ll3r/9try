import { addErrorTexts } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";

// What the game's SQL functions (0097) answer when they refuse, in words. Added when a game screen loads.
addErrorTexts([
  ["game not found", t("Ván này không còn nữa.")],
  ["room not found", t("Không có phòng nào với mã này. Kiểm tra lại mã nhé.")],
  ["game full", t("Ván đã đủ người.")],
  ["game already started", t("Ván đã bắt đầu, không vào thêm được.")],
  ["not the host", t("Chỉ chủ phòng làm được việc này.")],
  ["not enough players", t("Cần ít nhất 4 người để bắt đầu.")],
  ["not your turn", t("Lúc này bạn chưa làm được việc này.")],
  ["invalid target", t("Không chọn được người này.")],
  ["guard same target", t("Không bảo vệ một người hai đêm liền.")],
  ["potion used", t("Bình thuốc này đã dùng rồi.")],
  ["not in game", t("Bạn không ở trong ván này.")],
  ["cannot speak now", t("Lúc này bạn chưa nói được ở đây.")],
  ["not the moderator", t("Chỉ quản trò làm được việc này.")],
  ["needs a moderator", t("Chọn một người làm quản trò trước khi bắt đầu.")],
  ["players do not match roles", t("Số người chơi phải bằng số lá bài.")],
  ["too many players", t("Đang có nhiều người hơn số lá bài.")],
  ["invalid roles", t("Bộ lá bài này chưa chơi được.")],
]);
