# Đánh giá độc lập CryptoTrust theo đề Topic 09 (mức Cao học)

**Ngày:** 2026-12-04, ghi lại 2026-12-05.

**Phạm vi:**
- gateway production (`worker/crypto/`, migration 0064–0129);
- console SOC (`src/modules/crypto/`);
- lab (`labs/topic09/`);
- bằng chứng và tài liệu (`docs/`, các PDF ở gốc repo).

**Cách làm:**
- Ba lượt soát chỉ đọc, độc lập với người viết code: lõi gateway, lab + bằng chứng, giao diện SOC.
- Mọi kết luận đối chiếu với đề (`Topic_09_Cloud_Gateway_SIEM_Cryptographic_Trust_Architecture_Revised.docx`): §18 bảng Đại học/Cao học, §22 checklist cuối, SR-01..SR-12, E1–E12, S0–S11.
- Cột "Sửa ở" trỏ tới giai đoạn trong kế hoạch ngày 2026-12-04.

**Trạng thái kiểm tra lúc đánh giá** (cây code `refactor/foundation` sau `44bae3a`, chưa commit):
- `npm run typecheck` 0 lỗi;
- `npm test` 70 file, 503/503 test;
- `npm run test:db` 70 file đều đạt; trong đó `crypto_trust` 39, `crypto_operations` 43, `soc_review_approvals` 43, `admin_gateway_protection` 50.

## 1. Kết luận tóm tắt

**Điểm mạnh:**
- Hệ thống rộng và chạy thật: PEP 6 bước, DPoP có kho chống phát lại, khóa ES256/EdDSA gắn `kid`, chuỗi băm cộng lô Merkle RFC 6962 có chữ ký.
- Luật H1–H14 có ánh xạ ATT&CK/OWASP; có duyệt hai người.
- Lab nhiều thành phần với harness thống kê.

**Vì sao vẫn bị trừ điểm:**
- 2/7 tiêu chí Cao học **thiếu** (hệ thống nhiều vùng; dữ liệu), 5/7 mới **một phần**.
- Một số cơ chế bảo mật trên production **mặc định mở**.
- Phần bằng chứng có chỗ **mâu thuẫn hoặc tự xác nhận**.

Một giám khảo đọc code sẽ thấy các lỗi ở mục 4 trước khi thấy điểm mạnh.

## 2. Bảng Cao học (§18)

| Tiêu chí | Yêu cầu Cao học | Hiện có | Kết luận | Sửa ở |
|---|---|---|---|---|
| Hệ thống | đa cluster/cloud hoặc nhiều vùng; bắt buộc định danh east–west | Một file Compose trên một máy. SPIRE chỉ một trust domain `topic09.local`; chỉ chứng chỉ client của Envoy là SVID; chứng chỉ server tĩnh. Production nối DB bằng HMAC chứ không bằng định danh workload | **Thiếu** | P4 |
| AuthN | so sánh DPoP với mTLS/token gắn chứng chỉ | `labs/topic09/experiments/e2-cert.mjs` so bearer / DPoP / cert-bound / cả hai, nhưng trên server Node tự dựng. Listener Envoy là HTTP thường (`envoy/envoy.yaml:3-9`); bridge chỉ nhận Bearer RS256 (`authz/server.mjs:54-61`) | Một phần | P4 |
| AuthZ | RBAC + ABAC/ReBAC, mô hình hình thức, test độ phủ | `opa/topic09.rego` 4 luật; `worker/crypto/policy.js` 3 chế độ. Không có `opa test`, không đo độ phủ, không có decision log. Fixture không kiểm quyền theo object (`fixtures/server.mjs:41-42`) | Một phần | P4, P6 |
| Mật mã | ≥ 3 thuật toán; cycles + vi kiến trúc; đánh đổi KMS/HSM | 4 thuật toán. **Mọi lần chạy ghi `perf_event_paranoid: 4`, chưa từng đo cycles.** Vault chế độ dev, không nằm trên đường request (E6) | Một phần | P6 |
| SIEM | ≥ 10 hunt; ATT&CK theo bằng chứng; thí nghiệm toàn vẹn | 10 hunt lab + 14 luật production; E7 chạy ngoại tuyến; lô Merkle trên production. Vector nhận log bằng bearer qua HTTP. Không nạp log IdP/PDP/KMS | Một phần | P3, P4, P5 |
| Dữ liệu | tách tập theo lần chạy/cấu hình; drift, xoay khóa, lỗi | 120 sự kiện seed/lần + 100 dòng CTGAN/lần. Nhãn đặt cho khớp hunt, không theo S0–S11. `client_id`, `iss`, `aud_hash`, `policy_id`, `kid` là hằng số; độ trễ tính bằng công thức. Corpus không được xuất ra file | **Thiếu** | P6 |
| Đánh giá | p99, cycles, độ trễ policy, độ trễ SIEM, chỉ số phát hiện, rủi ro còn lại | Có p99, E3, P/R/F1/FPR (E12), rủi ro ở runbook §9. Không có cycles, độ trễ SIEM, thời gian phát hiện. E10 chỉ 1/5/25 kết nối, 15–25 request | Một phần | P6 |

## 3. Checklist cuối (§22)

| # | Mục | Kết luận | Bằng chứng / thiếu gì |
|---|---|---|---|
| 1 | Kiến trúc, ranh giới tin cậy, luồng F0–F6 | Đạt | `docs/evidence/crypto-architecture.md` §6a |
| 2 | Tách AuthN, AuthZ, kiểm soát truy cập theo object | Đạt ở production, một phần ở lab | lab backend không kiểm object |
| 3 | Gateway là PEP | Đạt | `worker/crypto/pep.js`; Envoy `ext_authz` |
| 4 | PKCE S256; không dùng luồng cũ làm mốc production | Một phần | lab có `topic09-pkce`, nhưng lần chạy 19/11 được 0/4 vì lỗi bị nuốt. Mọi lần chạy tự động dùng password grant (`experiments/lib.mjs` `labToken`). Production dùng luồng implicit mặc định của supabase-js (`src/kernel/supabase.ts:8`) |
| 5 | Allow-list thuật toán + kiểm iss/aud/exp/nbf/typ/key | Một phần | token gateway đủ (`tokens.js:100-135`) nhưng thiếu `requiredClaims`. Token Supabase lùi về `/auth/v1/user` (`tokens.js:210-225`). Bridge lab không kiểm `typ`, `cnf` |
| 6 | Có ràng buộc người gửi | Đạt | DPoP production; E2-cert |
| 7 | mTLS east–west / định danh workload | Đạt trong một trust domain | E5, `topic09-spire-svid.json` |
| 8 | Dùng RFC 9421 thay HMAC tự chế | Đạt ở lab; production vi phạm | `httpsig.mjs` khớp vector RFC. Header chứng thực production là HMAC tự chế, không có test vector |
| 9 | Khóa trong KMS/HSM hoặc có lý do | Một phần | chỉ E6. Production lưu khóa riêng dạng JWK rõ trong Durable Object |
| 10 | Không có secret thô trong dữ liệu/SIEM | Một phần | băm không khóa; chuỗi lưu `actor_id` và PII trước/sau; chỉ có một regex quét trong E7 |
| 11 | Xoay khóa/chứng chỉ/JWKS và test cache cũ | Một phần | có xoay khóa; không có test JWKS cũ (E9 không có script lab) |
| 12 | Fixture phân quyền theo object | Một phần | chỉ sandbox production (E8) |
| 13 | Cycles + p95/p99 | Một phần | có p99; không có cycles |
| 14 | Test replay/forgery/downgrade/bypass/fail-open | Đạt | E2-cert, E3, E11, bộ 24 biến thể, `crypto-gateway-check.json` 35/35 |
| 15 | SIEM tương quan IdP + gateway + PDP + KMS + workload/cloud | **Thiếu** | lab chỉ nối gateway với workload theo `request_id`; checklist trong console trích E12 làm bằng chứng nhưng E12 không thử tương quan |
| 16 | ATT&CK theo bằng chứng; OWASP cho misuse test | Một phần | bảng ở research plan §7; LAB-H03/H05/H06/H07 không có mã ATT&CK; luật lab không mang trường ánh xạ |
| 17 | Toàn vẹn/nguồn gốc telemetry + test sửa/mất | Một phần | E7 ngoại tuyến; lô Merkle production; đường nhận log lab không xác thực nguồn |
| 18 | Ma trận truy vết | Một phần | chỉ có CSV sinh trong gói bằng chứng và slide 3 |
| 19 | Runbook + rủi ro còn lại | Đạt | `docs/topic09-runbook.md` |

## 4. Bảo mật production

Mức: **N** nghiêm trọng, **C** cao, **T** trung bình, **Th** thấp.

| # | Mức | Phát hiện | Vị trí | Sửa ở |
|---|---|---|---|---|
| 1 | N | `crypto_gateway_attested()` trả `true` khi chưa đặt secret; `assert_app_admin` bỏ qua kiểm. Theo `docs/deployment.md`, việc bật là tùy chọn, nên production có thể đang **không có chứng thực**: JWT của admin gọi thẳng được mọi RPC `crypto_*` | `0127:80-83`, `0127:306-307` | P1a |
| 2 | C | Header v1 (không có phiên) vẫn được nhận. HMAC chỉ phủ thời gian, user, tên hàm, phiên; không phủ tham số, body, `request_id`. Cửa sổ 60 giây, không có nonce. Secret lưu dạng rõ trong bảng | `0127:94-112`, `0127:49-58`, `0090:18,117` | P1a |
| 3 | C | Token Supabase lỗi vì bất kỳ lý do gì thì lùi về `GET /auth/v1/user`: bỏ qua allow-list thuật toán, nhận cả HS256 cũ, mất lý do từ chối, mỗi token xấu tốn một lời gọi ra ngoài. Cloud đã ký ES256 nên không cần đường lùi | `worker/crypto/tokens.js:210-225` | P1a |
| 4 | C | Một audience `crypto-admin` cho cả plane admin, app_admin và sandbox. Profile p0 của sandbox nhận token admin như bearer ngay trên host production | `tokens.js:13`, `pep.js:151,168-185` | P1a |
| 5 | T | Thiếu `requiredClaims` (exp/iat/jti) và tuổi tối đa | `tokens.js:121-127` | P1a |
| 6 | C | Kẻ trộm được token Supabase (bearer trong localStorage; CSP chỉ báo cáo, `public/_headers:3`) đổi được lấy token gateway gắn DPoP trên khóa của hắn, vì proof lúc cấp token không có `ath` hay khóa kỳ vọng. Không có DPoP nonce | `pep.js:127`, `routes/admin.js:79` | P1c, P1e |
| 7 | C | Scope trong DB chỉ là `crypto` hoặc `*`; mọi lần cấp đều ghi `*`, nên quyền đọc và quyền thao tác không tách; `security_auditor` không dùng được | `0064:8`, `0088:274`, `0126:208`, `0127:882` | P1b |
| 8 | C | Khóa token xoay và khóa audit được tạo ở dạng xuất được, lưu JWK rõ trong SQLite của DO; khóa riêng gửi sang Worker mỗi lần làm mới cache | `guard.js:154-169,276,293-298`, `tokens.js:58,68` | P1c |
| 9 | C | Kho khóa sập thì khóa env được coi là đang dùng, nên **một khóa env đã nghỉ có thể được nhận lại**. Khóa tạm theo isolate dùng chung một `kid` | `tokens.js:47-51,57-61,72-73` | P1c |
| 10 | T | Khóa đang dùng không thu hồi được nếu không xoay trước. Cổng duyệt nghỉ khóa sớm bảo vệ cửa sổ 6 phút, trong khi tự duyệt phải chờ 30 phút, nên cổng vô tác dụng | `response.js:133-138`, `0129:858` | P1b, P1c |
| 11 | C | `crypto_chain_status` báo `ok` mà không so head tính lại với head đã lưu, nên **xóa đuôi chuỗi không bị phát hiện**, trừ phần đã niêm phong | `0090:226-241`, `ui.tsx:437-446` | P1d |
| 12 | C | Không có trigger chỉ-thêm (yêu cầu CR-02 khẳng định là có). `actor_id ON DELETE SET NULL` nằm trong payload đã băm, nên xóa tài khoản (`delete-account`) làm gãy chuỗi | `0065:184`, `0064:41`, `supabase/functions/delete-account/index.ts:39` | P1d |
| 13 | T | Không có bằng chứng bao hàm/nhất quán, không có mỏ neo bên ngoài cho root | `audit.js` | P1d |
| 14 | C | Quét phát hiện, niêm phong và kiểm lô **chỉ chạy khi có tab console mở** | `presentation/live.ts:51,64-74` | P2 |
| 15 | T | Log biên gửi fire-and-forget, không xác thực, không nối chuỗi. Giới hạn 5000 dòng nên flood đẩy được bằng chứng cũ ra. `crypto_ingest_events` không có ai gọi | `telemetry.js:39-65`, `0064:418-437` | P2 |
| 16 | T | `actor_hash` là SHA-256 không khóa; `ip_hash` 64 bit vét cạn được. Chuỗi lưu `actor_id` thô và ảnh chụp PII trước/sau | `pep.js:100`, `gateway.js:31`, `0129:1100-1123` | P1d |
| 17 | T | `/crypto/api/log` nhận metadata tùy ý và loại sự kiện tùy ý (giả được `key_rotated`) | `routes/admin.js:191-201` | P1b |
| 18 | C | Duyệt hai người: admin nào cũng hủy được yêu cầu của người khác; admin đơn độc tự duyệt một lần, tạo tài khoản thứ hai, rồi tự duyệt tiếp. Xoay khóa, chặn, đình chỉ, tắt luật (kể cả H6/H10/H14) không cần duyệt | `0129:847-858`, `0129:954-958` | P1b |
| 19 | Th | Lý do từ chối trả cho người gọi cho biết bước kiểm nào hỏng. Origin dev nằm trong CORS production | `gateway.js:96-101`, `http.js:3` | P1a |
| 20 | Th | Code còn chạy nhưng không dùng: routes accounts trong `/crypto` vẫn mở thao tác đình chỉ/cấp quyền; `useFeedback` gọi RPC đã khóa; hai bộ mã yêu cầu chồng nhau (SR-01 và T9-SR-01) | `routes/accounts.js`, `CryptoGatewayClient.ts:216-232`, `0065:171`, `0087:12` | P1b |
| 21 | T | Không có PKCE trên production (SR-03). Đường duy nhất bị ảnh hưởng là `signInWithOAuth`; magic link dùng `token_hash`, nút Google dùng id_token có nonce | `src/kernel/auth.tsx:101-157` | P1e |
| 22 | T | Thời gian từng bước chỉ có trong header; các bước chỉ dùng CPU đọc ra ~0 ms vì đồng hồ của Workers chỉ chạy khi có I/O | `pep.js:25` | P5.2 |

## 5. Bằng chứng và thí nghiệm

| Thí nghiệm | Trạng thái | Thiếu |
|---|---|---|
| E1 | µs/phép cho 4 thuật toán | không có cycles/instructions; p99 = max của 30 giá trị |
| E2 | 120 lần trộm/chế độ; 10.200 vòng/chế độ | không qua Envoy; không có throughput |
| E3 | in-process vs OPA loopback, 8 ca | PDP "từ xa" cùng máy |
| E4 | khớp vector RFC 9421 B.2.6 và RFC 9530; 12 ca sửa | chỉ in-process; chưa áp ở gateway |
| E5 | 8 ca định danh; mTLS mới vs dùng lại | một trust domain; không có mốc token tĩnh |
| E6 | Vault Transit dev | không ở trên đường request |
| E7 | 5 cơ chế × 7 kiểu sửa | ngoại tuyến, không chạy trên pipeline thật |
| E8 | chỉ trên console, 45 request | không có trong lab; không tách BFLA |
| E9 | một lần xoay trên production | không đo JWKS cũ / `kid` lạ |
| E10 | 1/5/25 kết nối | **thiếu** 50/100+, CPU, độ trễ SIEM |
| E11 | dừng OPA/authz/service-a/Keycloak/Vector | không có KMS; chỉ `docker stop` sạch |
| E12 | dev P 0,90 F1 0,916; giữ lại P 0,615 R 1,0 F1 0,724 | **recall 1,0 do `apply_scenario_projection` (`gan/server.py:163-199`) ghi đúng trường hunt hỏi**; 6 hunt trượt ngưỡng F1 ≥ 0,8 của chính nó; không đo thời gian phát hiện |

**Vệ sinh bằng chứng:**
- **Số liệu vênh nhau giữa các tài liệu:**
  - research plan §0 dùng lần chạy 14/11 (bearer 0,39 ms, DPoP 0,82 ms), còn `topic09-lab-results.md` sinh tự động dùng lần chạy 19/11 (0,255 / 0,648 ms);
  - slide 13 làm tròn tay;
  - proposal trộn hai lần chạy;
  - độ trôi giữa các lần chạy lớn hơn nhiều so với CI trong một lần chạy, mà không có phép gộp nào.
- CI đã tính nhưng bảng kết quả không hiện.
- Lần chạy PKCE hỏng (0/4, lỗi bị nuốt) hiện như kết quả mới nhất, trong khi slide ghi "10/10 runs, 0 failures".
- Provenance ghi commit `d358a5f`, trong khi code thí nghiệm chỉ được commit lần đầu ở `96193b0`.
- `.lab-data/` bị gitignore; CSV phần lớn là tóm tắt (E2 giữ trung vị từng lần lặp, không giữ 10.200 mẫu).
- `crypto-architecture.md`:
  - dòng 245 nói SPIRE, xoay SVID và token gắn chứng chỉ "not claimed as implemented", trong khi chúng có;
  - hàng F2 nói TLS 1.3 tại listener Envoy là HTTP thường.
- Slide 6:
  - ghi SPIFFE ID `spiffe://9try.internal/...`, xoay 60 phút; thực tế là `spiffe://topic09.local/ns/research/sa/envoy-gateway`, TTL 120 giây;
  - slide 3 gán các ca âm JWT cho E1, thực ra nằm ở E11.
- Đếm test lệch: 349/402 trên slide, 409 trong proposal.
- Chi phí mTLS kết nối mới là 1,8–2,4 ms ở E2-cert nhưng 8,0 ms ở E5, không giải thích.
- `docs/evidence/platform-g-before-after-live.json:18` khẳng định chứng thực đang được áp trên production; điều này cần kiểm lại (mục 4, dòng 1).

**Proposal đã hứa nhưng chưa giao** (`NT219_Topic09_Cryptographic_Trust_Proposal_EN.pdf`, bảng 8):
- luật SIEM nhiều trường với F1 ≥ 0,85;
- kiểm thử tải nhiều người dùng;
- bảng so sánh Envoy/Kong/API Shield;
- lập luận CR1–CR4;
- thiết kế lưu khóa kiểu FIPS 140-3;
- WebAuthn MFA;
- đánh giá ML-DSA;
- bộ kiểm Merkle ngoại tuyến;
- báo cáo cuối song ngữ.

## 6. Giao diện SOC

**Lỗi:**
- `TelemetrySection.tsx:19-25`: cửa sổ thời gian cố định từ lúc mở trang.
- `OverviewSection.tsx:262-263`: chế độ 7 ngày vẫn hiện tổng 24 giờ.
- `ReviewSection.tsx:709-719`: "Tải thêm" bỏ qua `next_before`.
- Đồng hồ đếm ngược trong `GuardPanel` không chạy.
- Danh sách cảnh báo không tự làm mới.

**Trợ năng:**
- `Tabs` không có `tabpanel` / `aria-controls` / phím mũi tên.
- Mọi nút thu/mở cùng tên.
- Mọi tiêu đề đều là h2.
- Bảng lệnh thiếu `aria-activedescendant`.
- Canvas chỉ dùng chuột, chữ 11–12px.

**Chữ:** nhiều chữ tiếng Anh nằm ngoài `t()`: nhãn điều hướng, `ui.tsx` errorText, `parts.tsx`, `charts.tsx`, glyph, `REASONS`, `STEP_LABELS`, các biến thể.

**Màu:**
- Cảnh báo thường và nguy hiểm cùng màu đỏ (`DetectionsSection.tsx:104-110`), trái quy tắc "đỏ chỉ khi bất thường".
- Khóa đang dùng và khóa đã nghỉ cùng tông.
- Spec `pages/crypto-console.md` lệch `console.css` 9 giá trị.

**Còn thiếu so với một SOC thật:**
- người nhận và SLA;
- vụ việc;
- trang thực thể;
- dòng thời gian gộp theo `request_id`;
- ma trận ATT&CK;
- chỉ số theo từng luật;
- playbook;
- sơ đồ F0–F6 sống;
- dòng thời gian vòng đời khóa;
- độ trễ của pipeline.

## 7. Kế hoạch khắc phục

| Giai đoạn | Đóng các mục |
|---|---|
| P1a | 4.1–4.5, 4.19; checklist 5, 8 |
| P1b | 4.7, 4.10, 4.17, 4.18, 4.20 |
| P1c | 4.6 (một phần), 4.8–4.10; checklist 9 |
| P1d | 4.11–4.13, 4.16; checklist 10, 17 |
| P1e | 4.6, 4.21; checklist 4 |
| P2 | 4.14, 4.15 |
| P3 | checklist 8, 10, 17 trên production |
| P4 | §18 Hệ thống, AuthN, AuthZ; checklist 2, 4, 7, 12, 15 |
| P5 | mục 6; 4.22; checklist 16, 18 |
| P6 | §18 Mật mã, Dữ liệu, Đánh giá; mục 5; checklist 11, 13 |
| P7 | sửa toàn bộ tài liệu; đánh giá lại |

## 8. Đánh giá lại

*(điền ở P7 bằng một lượt soát mới, độc lập)*
