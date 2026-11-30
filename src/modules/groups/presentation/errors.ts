import { addErrorTexts } from "../../../kernel/errors";
import { t } from "../../../kernel/i18n";

// What the group functions of 0100 answer when they refuse, in words. Added when a group screen loads.
addErrorTexts([
  ["not allowed", t("Chỉ chủ nhóm hoặc quản trị làm được việc này.")],
  ["not a friend", t("Chỉ thêm được người đã là bạn của bạn.")],
  ["invalid members", t("Hãy chọn từ 1 đến 50 người.")],
  ["invalid group", t("Tên nhóm cần 1–120 ký tự, mô tả tối đa 300 ký tự.")],
  ["invalid avatar", t("Ảnh nhóm không hợp lệ hoặc quá lớn. Hãy chọn ảnh khác.")],
]);
