import { t } from "../../../kernel/i18n";

/** A legacy id ("T9-SR-04", "T9-SR-14") as the catalogue names it since migration 0132 ("SR-04", "CR-05"). */
function legacyToId(n: string): string {
  const number = Number(n);
  return number <= 12 ? `SR-${n}` : `CR-${String(number - 9).padStart(2, "0")}`;
}

/** The id to show: the catalogue's own since 0132; an old "T9-SR-xx" from a stored run is translated. */
export function formatControlId(id: string): string {
  return id.replace(/^T9-SR-(\d{2})$/i, (_, n: string) => legacyToId(n));
}

/** The database key of a shown id: the same since 0132 (old ids resolve through crypto_requirement_aliases). */
export function rawControlId(displayId: string): string {
  return formatControlId(displayId.trim().toUpperCase());
}

/** Formats a comma/semicolon-separated checklist explanation cleanly for the UI without exposing internal doc paths. */
export function formatChecklistReason(text: string): string {
  return text
    .replace(/\bT9-SR-(\d{2})\b/gi, (_, n: string) => legacyToId(n))
    .replace(/docs\/topic09-research-plan\.md/gi, t("Tài liệu ánh xạ ATT&CK / OWASP"))
    .replace(/docs\/topic09-runbook\.md/gi, t("Sổ tay vận hành & xoay khóa"))
    .replace(/docs\/evidence\/crypto-architecture\.md/gi, t("Sơ đồ kiến trúc bảo mật Zero-Trust"));
}

/** Human-friendly label for automated cryptographic benchmark & verification suites. */
export function benchmarkTitle(id: string, fallback: string): string {
  const names: Record<string, string> = {
    PKCE: t("Đăng nhập OAuth + PKCE S256"),
    E1: t("Đo tốc độ chữ ký ES256 / EdDSA / HS256"),
    "E1-cycles": t("Đo chu kỳ CPU cho bộ chữ ký OpenSSL"),
    E2: t("Chống đánh cắp Token: Bearer vs DPoP"),
    "E2-cert": t("Ràng buộc người gửi: DPoP & mTLS"),
    E3: t("Đặt điểm quyết định chính sách (PDP / OPA)"),
    E4: t("Toàn vẹn HTTP chuẩn RFC 9421 & RFC 9530"),
    E5: t("Tin cậy dịch vụ nội bộ (mTLS / SPIRE)"),
    E6: t("Quản lý khóa ký qua KMS / Vault Transit"),
    E7: t("Chống sửa xóa log: Hash Chain & Merkle"),
    E8: t("Phân quyền đối tượng chống BOLA (RBAC/ABAC/ReBAC)"),
    E9: t("Xoay khóa JWKS không gián đoạn & thu hồi khẩn cấp"),
    E10: t("Độ trễ Gateway dưới tải đồng thời (p50/p95/p99)"),
    E11: t("Kiểm thử Fail-Closed khi mất dịch vụ phụ thuộc"),
    E12: t("Đánh giá bộ săn mối đe dọa SIEM (H1–H14)"),
    F6: t("Phát hiện & phản ứng tự động với sự cố"),
    "security-suite": t("Bộ 24 kịch bản kiểm thử tấn công PEP"),
    load: t("Kiểm thử chặn tràn lưu lượng DDoS (Guard)"),
  };
  return names[id] ?? fallback;
}

export interface ArchitectureLayer {
  id: string;
  step: number;
  title: string;
  tagline: string;
  summary: string;
  principle: string;
  mechanism: string;
  controls: readonly string[];
  liveTo: string;
  liveLabel: string;
  glyph: string;
}

/**
 * 10-layer Zero-Trust Cryptographic Architecture blueprint rendered directly in /crypto/verify.
 * Pure product-grade engineering documentation with direct links into live interactive controls.
 */
export function getArchitectureLayers(): readonly ArchitectureLayer[] {
  return [
    {
      id: "trust-boundaries",
      step: 1,
      title: t("Phân tích Ranh giới Tin cậy & 4 Mặt phẳng"),
      tagline: t("Zero-Trust · Không tin mặc định theo vị trí mạng"),
      summary: t("Tách biệt rõ 4 mặt phẳng: Định danh (Identity), Cổng thực thi biên (Edge PEP), Quản trị khóa (Key Control) và Giám sát kiểm toán (Audit & SIEM). Mọi ranh giới đều xác minh độc lập."),
      principle: t("Xác minh tường minh theo NIST SP 800-207: trình duyệt, Cloudflare Worker và PostgreSQL không tin lẫn nhau nếu thiếu bằng chứng mật mã hợp lệ."),
      mechanism: "Browser (Web Crypto P-256) → Edge Worker PEP (Durable Objects) → PostgreSQL RPC (SECURITY DEFINER + HMAC)",
      controls: ["SR-01", "CR-06"],
      liveTo: "/crypto",
      liveLabel: t("Mở Tổng quan SOC"),
      glyph: "overview",
    },
    {
      id: "assets",
      step: 2,
      title: t("Phân loại & Bảo vệ Tài sản Trọng yếu (A1–A4)"),
      tagline: t("Khóa trình duyệt · Dữ liệu phân quyền · Khóa ký · Nhật ký"),
      summary: t("Xác định 4 nhóm tài sản cần bảo vệ theo CIA + chống chối bỏ: phiên/khóa DPoP ở trình duyệt (A1), dữ liệu & quyền đối tượng (A2), cặp khóa ký JWKS/Audit (A3) và sổ cái kiểm toán (A4)."),
      principle: t("Khóa riêng DPoP tạo trực tiếp bằng Web Crypto với cờ không thể trích xuất; khóa riêng ký Audit nằm ngoài DB để tránh admin DB tự sửa log."),
      mechanism: "A1: P-256 extractable=false · A2: Row/Object ACL · A3: Worker Secrets + JWKS · A4: Append-only Merkle Ledger",
      controls: ["SR-04", "SR-06", "SR-08", "CR-05"],
      liveTo: "/crypto/keys?tab=sessions",
      liveLabel: t("Xem Phiên DPoP & Vai trò"),
      glyph: "access",
    },
    {
      id: "threat-model",
      step: 3,
      title: t("Mô hình Đe dọa & Tác nhân Tấn công"),
      tagline: t("STRIDE · MITRE ATT&CK · OWASP API Security Top 10"),
      summary: t("Bao phủ 4 nhóm kẻ tấn công: kẻ đánh cắp/phát lại token trên mạng, người dùng hợp lệ vượt quyền đọc dữ liệu người khác (BOLA), tài khoản nội bộ ghi thẳng DB né Gateway và nguồn spam chữ ký gây DoS."),
      principle: t("Ánh xạ trực tiếp từng mối đe dọa (T1–T10) vào 24 biến thể tấn công giả lập và 14 quy tắc phát hiện thời gian thực H1–H14."),
      mechanism: "ATT&CK T1550.001 (Token Theft) · T1562.008 (Log Tamper) · T1499 (DoS) · OWASP API1 / API2 / API4 / API5",
      controls: ["SR-02", "SR-04", "SR-06", "CR-07"],
      liveTo: "/crypto/requests",
      liveLabel: t("Thử 24 kịch bản tấn công"),
      glyph: "requests",
    },
    {
      id: "security-controls",
      step: 4,
      title: t("Tiêu chuẩn Kiểm soát Bảo mật (SR-01 → CR-07)"),
      tagline: t("Tiêu chí đạt / không đạt xác định tại từng ranh giới"),
      summary: t("Mỗi yêu cầu bảo mật đều gắn chặt với một cơ chế mật mã cụ thể và bài kiểm thử tự động có thể đối chiếu bất cứ lúc nào."),
      principle: t("Chuỗi truy vết khép kín: Mối đe dọa → Tiêu chuẩn SR → Cơ chế thực thi → Kết quả kiểm thử & Bằng chứng SHA-256."),
      mechanism: "SR-02 (JWT Allow-list) · SR-04 (DPoP) · SR-06 (BOLA/ReBAC) · SR-08 (Rotation) · CR-05 (Merkle) · CR-06 (HMAC)",
      controls: ["SR-02", "SR-04", "SR-06", "SR-08", "CR-05", "CR-06"],
      liveTo: "/crypto/verify?tab=matrix",
      liveLabel: t("Mở Ma trận Kiểm soát"),
      glyph: "evidence",
    },
    {
      id: "pep-pipeline",
      step: 5,
      title: t("Cổng 6 tầng PEP Xếp theo Chi phí Mật mã"),
      tagline: t("Chống DoS xác minh chữ ký · Fail-Closed từ ngoài vào trong"),
      summary: t("Yêu cầu đi qua 6 chốt kiểm tra từ rẻ nhất (0 µs bộ nhớ Edge Guard) đến đắt hơn (xác minh chữ ký JWT & DPoP, kiểm tra chính sách và HMAC tới DB)."),
      principle: t("Tấn công tràn hoặc nguồn vi phạm nhiều lần bị chặn ngay ở tầng 1 với 0 phép toán mật mã, giữ nguyên tài nguyên cho người dùng thật."),
      mechanism: "1. Guard (0 µs) → 2. Token (~56 µs) → 3. DPoP (~67 µs) → 4. Quota (~12 µs) → 5. ReBAC (~1 µs) → 6. DB HMAC (~9 µs)",
      controls: ["SR-02", "SR-04", "SR-06", "SR-11", "CR-06"],
      liveTo: "/crypto/requests?tab=ddos",
      liveLabel: t("Kiểm thử Chặn tràn DDoS"),
      glyph: "shield",
    },
    {
      id: "key-lifecycle",
      step: 6,
      title: t("Quản trị Vòng đời Khóa & Cửa sổ Chồng lấn"),
      tagline: t("RFC 8725 · Ràng buộc kid → alg · Xoay khóa không gián đoạn"),
      summary: t("Chống tấn công hạ cấp thuật toán (alg=none / HS256) bằng cách gắn cứng thuật toán theo kid phía máy chủ. Xoay khóa Ed25519/ES256 vẫn giữ khóa cũ xác minh đủ 360 giây trước khi rút khỏi JWKS."),
      principle: t("Bất đẳng thức chuyển tiếp an toàn: Δ_overlap (360s) ≥ TTL token (300s) + sai số đồng hồ (60s), kèm nút thu hồi tức thời khi nghi lộ khóa."),
      mechanism: t("Active Key (ký mới) + Verify-Only Overlap (360s) + Emergency Retire (từ chối ngay lập tức) · /.well-known/jwks.json"),
      controls: ["SR-02", "SR-08"],
      liveTo: "/crypto/keys",
      liveLabel: t("Thử Xoay khóa JWKS"),
      glyph: "keys",
    },
    {
      id: "crypto-mechanisms",
      step: 7,
      title: t("Cơ chế Mật mã Ứng dụng (DPoP · Merkle · HMAC)"),
      tagline: t("RFC 9449 · RFC 8725 · RFC 6962 · HMAC-SHA256"),
      summary: t("Kết hợp 4 chuẩn mật mã mở: DPoP gắn token với khóa P-256 chống replay (jti một lần), chữ ký EdDSA/ES256, cây Merkle RFC 6962 tách miền 0x00/0x01 và chứng thực HMAC giữa Gateway–DB."),
      principle: t("Không dùng sơ đồ mật mã tự chế; mọi chữ ký, băm và cấu trúc cây đều có thể kiểm chứng độc lập bằng khóa công khai."),
      mechanism: "h_i = SHA-256(h_{i-1} || canon(e_i)) · Leaf = SHA-256(0x00 || h_k) · Node = SHA-256(0x01 || L || R)",
      controls: ["SR-04", "SR-07", "SR-09", "CR-05", "CR-06"],
      liveTo: "/crypto/audit",
      liveLabel: t("Niêm phong & Xác minh Merkle"),
      glyph: "audit",
    },
    {
      id: "edge-implementation",
      step: 8,
      title: t("Thực thi Đầu–Cuối (Edge Worker + Durable Object + Postgres)"),
      tagline: t("Không mô phỏng giả · Mọi yêu cầu chạy thật qua hạ tầng biên"),
      summary: t("Toàn bộ xác minh JWT, DPoP replay cache, bộ đếm hạn mức Guard và nhật ký Edge chạy trực tiếp trên Cloudflare Worker + Durable Objects, kết nối PostgreSQL RPC với lọc sạch bí mật."),
      principle: t("Tuyệt đối không lưu token thô, cookie, mật khẩu hay khóa riêng trong bất kỳ bảng nhật ký hay tệp xuất dữ liệu nào (SR-10)."),
      mechanism: t("Web Crypto Subtle API ↔ Worker Edge PEP + Durable Objects ↔ Postgres SECURITY DEFINER RPC (chỉ lưu hash định danh)"),
      controls: ["SR-10", "CR-06"],
      liveTo: "/crypto/telemetry",
      liveLabel: t("Xem Lưu lượng Gateway trực tiếp"),
      glyph: "telemetry",
    },
    {
      id: "intrusion-detection",
      step: 9,
      title: t("Phát hiện Xâm nhập & Chống Lạm quyền (H1–H14)"),
      tagline: t("Tương quan sự kiện Edge + Chuỗi Audit · Phản ứng 1 chạm"),
      summary: t("13 quy tắc tự động quét mỗi phút để phát hiện ngay tài khoản thường đòi token admin (H3), dùng lại phiên đã hủy (H4), ghi thẳng DB né Gateway (H10), replay DPoP (H11) hay giả mạo chữ ký (H13)."),
      principle: t("Mọi cảnh báo đều truy vết được về request_id gốc và cho phép khóa cứng nguồn tấn công ở tầng Edge Guard chỉ bằng 1 chạm."),
      mechanism: t("4 nhóm giám sát: Leo thang (H3/H4/H10) · Token (H1/H2/H11/H13) · Sửa log (H6) · Quét/Tràn (H5/H8/H12)"),
      controls: ["SR-09", "SR-11", "CR-07"],
      liveTo: "/crypto/detections",
      liveLabel: t("Mở Cảnh báo H1–H14 & Bảo vệ"),
      glyph: "detections",
    },
    {
      id: "performance-verification",
      step: 10,
      title: t("Đo Hiệu năng Thực nghiệm & Sổ cái Bằng chứng SHA-256"),
      tagline: t("Phân vị p50 / p95 / p99 · Đối chiếu băm độc lập"),
      summary: t("Cho phép chạy trực tiếp bộ đo tốc độ mật mã, kiểm tra chống trộm token, kiểm thử BOLA và độ trễ đồng thời ngay trên trình duyệt, xuất gói ZIP kèm mã băm SHA-256 neo vào chuỗi Audit."),
      principle: t("Mọi tuyên bố bảo mật và hiệu năng đều được chứng minh bằng số liệu đo thực tế và chữ ký số có thể tái kiểm tra."),
      mechanism: t("ES256 ~57 µs · EdDSA ~77 µs · Guard 0 µs · Merkle verify ~2.25 µs/event · Xuất ZIP + SHA-256"),
      controls: ["SR-02", "SR-04", "SR-06", "SR-09"],
      liveTo: "/crypto/verify?tab=benchmarks",
      liveLabel: t("Chạy Bộ đo Hiệu năng"),
      glyph: "experiments",
    },
  ];
}
