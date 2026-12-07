// What each refusal code of the gateway means, in clear concise language for SOC operators.
//
// A code is `error` or `error:reason` exactly as the gateway writes it in the answer, the decision
// trace and the edge log (worker/crypto). A code missing here is shown as it is, never guessed.

import { t } from "../../../kernel/i18n";
import type { StepName } from "./Exchange";

export interface Explanation {
  /** One short sentence: what happened. */
  text: string;
  step: StepName | "route";
  /** The standard or rule the check comes from, when there is one. */
  basis?: string;
}

const proof = (text: string, basis = "RFC 9449 §4.3"): Explanation => ({ text, step: "proof", basis });
const token = (text: string, basis = "RFC 8725 / RFC 9068"): Explanation => ({ text, step: "token", basis });
const policy = (text: string): Explanation => ({ text, step: "policy", basis: "policy.js, crypto-gateway-v2" });
const backend = (text: string, basis?: string): Explanation => ({ text, step: "backend", basis });

export const REASONS: Record<string, Explanation> = {
  // guard
  blocked: { text: t("Nguồn bị tạm khóa sau nhiều lần gửi sai liên tiếp."), step: "guard", basis: "abuse guard (T10)" },
  rate_limited: { text: t("Vượt hạn mức tốc độ trong cửa sổ hiện tại."), step: "guard", basis: "RFC 6585 429, RateLimit headers" },
  guard_unavailable: { text: t("Edge Guard không phản hồi — từ chối theo chế độ đóng an toàn."), step: "guard", basis: "SR-11" },
  auto_failed_checks: { text: t("Edge Guard tự khóa nguồn do lặp lại lỗi token/DPoP."), step: "guard", basis: "abuse guard (T10)" },
  crypto_route_not_found: { text: t("Đường dẫn không tồn tại — chặn trước khi đọc thông tin xác thực."), step: "route" },
  origin_not_allowed: { text: t("Nguồn gốc trình duyệt không nằm trong danh sách cho phép."), step: "route", basis: "CORS" },

  // token
  admin_token_required: token(t("Thiếu token truy cập của cổng bảo mật.")),
  "admin_token_invalid:malformed": token(t("Token không đúng cấu trúc JWT hợp lệ.")),
  "admin_token_invalid:wrong_type": token(t("Sai loại token (yêu cầu typ là at+jwt)."), "RFC 9068 §2.1"),
  "admin_token_invalid:algorithm_not_allowed": token(t("Thuật toán ký trong token không nằm trong danh sách cho phép."), "RFC 8725 §3.1"),
  "admin_token_invalid:unknown_kid": token(t("Mã khóa (kid) không tồn tại hoặc đã bị thu hồi.")),
  "admin_token_invalid:algorithm_key_mismatch": token(t("Thuật toán khai báo không khớp với loại khóa đã gán."), "RFC 8725 §3.1"),
  "admin_token_invalid:bad_signature": token(t("Chữ ký token không hợp lệ — có dấu hiệu bị sửa hoặc giả mạo.")),
  "admin_token_invalid:expired": token(t("Token đã quá hạn sử dụng ngắn hạn (5 phút).")),
  "admin_token_invalid:wrong_audience": token(t("Token được cấp cho đích dịch vụ (aud) khác."), "RFC 8725 §3.9"),
  "admin_token_invalid:wrong_issuer": token(t("Token đến từ bên phát hành (iss) không hợp lệ.")),
  "admin_token_invalid:missing_claims": token(t("Token thiếu định danh người dùng, phiên hoặc khóa gắn kết (cnf.jkt).")),
  supabase_token_required: token(t("Thiếu token đăng nhập của người dùng đi kèm."), "Supabase Auth"),
  supabase_token_invalid: token(t("Token đăng nhập bị Supabase Auth từ chối."), "Supabase Auth"),
  token_subject_mismatch: token(t("Token Gateway và token đăng nhập thuộc hai tài khoản khác nhau.")),
  "admin_role_required:non_admin_token_request": token(t("Tài khoản thường yêu cầu cấp token quản trị và bị từ chối."), "SR-06"),

  // proof
  dpop_required: proof(t("Thiếu bằng chứng DPoP đi kèm token gắn khóa.")),
  dpop_key_mismatch: proof(t("Khóa ký DPoP không khớp khóa gắn với token (nghi lộ token)."), "RFC 9449 §6"),
  dpop_replayed: proof(t("Bằng chứng DPoP (mã jti) bị phát lại lần hai."), "RFC 9449 §11.1"),
  "dpop_invalid:bad_signature": proof(t("Chữ ký bằng chứng DPoP không hợp lệ.")),
  "dpop_invalid:stale": proof(t("Bằng chứng DPoP đã quá cũ hoặc lệch đồng hồ.")),
  "dpop_invalid:issued_in_future": proof(t("Thời điểm tạo DPoP nằm ở tương lai (lệch đồng hồ).")),
  "dpop_invalid:method_mismatch": proof(t("DPoP được ký cho phương thức HTTP (htm) khác.")),
  "dpop_invalid:address_mismatch": proof(t("DPoP được ký cho địa chỉ URL (htu) khác.")),
  "dpop_invalid:token_hash_mismatch": proof(t("Mã băm token (ath) trong DPoP không khớp token gửi lên.")),
  "dpop_invalid:wrong_type": proof(t("Sai loại tiêu đề chứng thực (yêu cầu dpop+jwt).")),
  "dpop_invalid:private_key_in_proof": proof(t("Tiêu đề DPoP chứa khóa bí mật nên bị từ chối.")),
  "dpop_invalid:missing_claims": proof(t("Bằng chứng DPoP thiếu mã jti hoặc thời điểm iat.")),

  // policy
  "policy_denied:no_matching_rule": policy(t("Không khớp quy tắc nào — từ chối mặc định (default-deny).")),
  "policy_denied:scope_not_granted": policy(t("Phạm vi (scope) của token không cho phép thao tác này.")),
  "policy_denied:role_not_granted": policy(t("Vai trò hiện tại không có quyền gọi chức năng này (BFLA).")),
  "policy_denied:zone_mismatch": policy(t("Tài nguyên nằm khác phân vùng truy cập (ABAC zone).")),
  "policy_denied:not_owner_or_shared": policy(t("Không phải chủ sở hữu hoặc người được chia sẻ tài nguyên (ReBAC).")),
  "policy_denied:not_owner": policy(t("Chỉ chủ sở hữu mới được phép thay đổi tài nguyên này.")),

  // backend and database
  "object_access_denied:backend_not_owner_or_shared": backend(t("Backend chặn truy cập trái phép đối tượng (ngăn BOLA tầng sau)."), "OWASP API1:2023"),
  object_access_denied: backend(t("Máy chủ tài nguyên từ chối quyền truy cập đối tượng."), "OWASP API1:2023"),
  "not_authorized:session_ended": backend(t("Phiên quản trị gắn với token đã bị thu hồi hoặc hết hạn."), "SR-03"),
  "not_authorized:role_missing": backend(t("CSDL không tìm thấy vai trò quản trị đang hiệu lực."), "SR-06"),
  "not_authorized:gateway_attestation": backend(t("CSDL từ chối lời gọi không có chứng thực HMAC từ Gateway."), "CR-06"),
  "not_authorized:not_authenticated": backend(t("CSDL không nhận diện được người dùng đã đăng nhập.")),
  database_error: backend(t("CSDL từ chối thực thi yêu cầu.")),
  database_unavailable: backend(t("Không thể kết nối CSDL — đóng an toàn.")),

  // response actions
  key_still_signing: backend(t("Không thể thu hồi khóa đang dùng để ký; hãy xoay khóa trước."), "SR-08"),
  key_not_found: backend(t("Không tìm thấy khóa đang hiệu lực với mã này.")),
  block_self: backend(t("Trùng địa chỉ đang vận hành Console — chặn tự khóa chính mình."), "SR-12"),
  signing_key_not_configured: backend(t("Chưa cấu hình khóa ký riêng cho thao tác xoay khóa.")),
  key_store_unavailable: backend(t("Kho khóa không phản hồi; chưa có thay đổi nào được áp dụng.")),
  telemetry_unavailable: backend(t("Dịch vụ nhật ký Edge không phản hồi.")),
  siem_unavailable: backend(t("Cụm SIEM mở rộng chưa kết nối trên môi trường hiện tại.")),
  gan_unavailable: backend(t("Dịch vụ sinh tập dữ liệu tổng hợp chưa kết nối.")),
};

const RULE_SUMMARIES: Record<string, string> = {
  H1: t("Nhiều yêu cầu gửi token hợp lệ nhưng ký bằng khóa DPoP khác thiết bị gốc."),
  H2: t("Thiếu hoặc sai định dạng bằng chứng DPoP lặp lại từ cùng một nguồn."),
  H3: t("Tài khoản thường tìm cách yêu cầu cấp token quản trị SOC."),
  H4: t("Tiếp tục sử dụng token thuộc phiên quản trị đã bị thu hồi hoặc hết hạn."),
  H5: t("Tốc độ gọi điểm cấp token tăng đột biến bất thường."),
  H6: t("Phát hiện đứt mạch chuỗi băm SHA-256 hoặc chênh lệch gốc Merkle STH."),
  H7: t("Tỷ lệ yêu cầu bị từ chối bất thường vượt ngưỡng nền."),
  H8: t("Dò quét liên tục nhiều đường dẫn không tồn tại hoặc vượt ngưỡng tràn."),
  H9: t("Ghi nhận sự kiện ngoài chuẩn lược đồ hoặc sai nguồn tin cậy."),
  H10: t("Phát hiện ghi trực tiếp vào CSDL không đi qua nhật ký chuỗi Gateway."),
  H11: t("Cùng một mã bằng chứng DPoP (jti) bị phát lại nhiều lần."),
  H12: t("Nguồn bị Edge Guard tự động khóa sau chuỗi kiểm tra sai liên tiếp."),
  H13: t("Thử hạ cấp thuật toán ký hoặc giả mạo chữ ký JWT không hợp lệ."),
  H14: t("Thao tác nhạy cảm được tự duyệt sau thời gian chờ một người."),
  H23: t("Tác vụ nền định kỳ của SOC chậm báo nhịp sống quá ngưỡng cho phép."),
};

/** Clear localized summary of a detection rule (avoids raw English DB strings on Vietnamese UI). */
export function ruleSummary(ruleId: string, fallback?: string | null): string {
  const key = ruleId.trim().toUpperCase();
  if (RULE_SUMMARIES[key]) return RULE_SUMMARIES[key];
  if (fallback && !/^fires on\b/i.test(fallback.trim())) return fallback;
  return t("Quy tắc phát hiện bất thường bảo mật theo chính sách SOC.");
}

/** Refusals that say a lab service is not running, not that a request was misused. */
export const isLabService = (code: string | null | undefined) => /^(siem|gan)_/.test(code ?? "");

/** The explanation of a code, trying `error:reason` first, then `error`. */
export function explain(code: string | null | undefined): Explanation | null {
  if (!code) return null;
  return REASONS[code] ?? REASONS[code.split(":")[0]] ?? null;
}
