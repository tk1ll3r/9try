# ĐẶC TẢ QUY CHUẨN TRÌNH BÀY BẢN ĐỀ XUẤT (PROPOSAL)
## TRƯỜNG ĐẠI HỌC CÔNG NGHỆ THÔNG TIN (ĐHQG-HCM) — HỌC PHẦN NT219

### 1. QUY CHUẨN THỂ THỨC PROPOSAL CHUẨN UIT

Bản Đề xuất đồ án học phần NT219 (`BÁO CÁO ĐỀ XUẤT ĐỒ ÁN MÔN HỌC (PROPOSAL)`) tuân thủ phong cách LaTeX tối giản đen trắng thuần túy (`#000000` trên `#ffffff`), một họ phông chữ thống nhất (`Liberation Serif` / `Times New Roman`, thang cỡ chữ đồng đều: thân bài `10.5pt`, bảng & tài liệu tham khảo `9pt`, chú thích `9.5pt`, toán nội dòng `1.0em`), ít chữ, giàu sơ đồ trực quan (**7 hình vector + 7 bảng cô đọng**, độ dài mục tiêu 12–13 trang A4), 0 gạch chân tiêu đề, 0 dấu chấm tròn (`<ul>` / `\begin{itemize}`), 0 đóng khung chữ/mã/phương trình:

- **Khổ giấy & Canh lề:** A4 (`210 mm × 297 mm`), lề trái `2.8 cm`, lề phải `2.0 cm`, lề trên `2.2 cm`, lề dưới `2.2 cm`.
- **Trang bìa:** Khung viền đôi nét đen vuông góc, không chèn huy hiệu tự chế, chừa dòng chấm (`......`) cho **Giảng viên hướng dẫn** và **Mã lớp**.
- **Hệ thống thử nghiệm (Nền tảng G — `https://9try.gnouht.space`):** Ứng dụng web cộng tác đa mô-đun vận hành thực tế trên Internet (React PWA chạy trên Cloudflare Workers/8 Durable Objects + Supabase Auth/PostgreSQL RLS) với 17 phân hệ thật, kèm mặt phẳng thử nghiệm cô lập (không lộ đường dẫn API nội bộ trong báo cáo) và phòng lab Docker đối chứng.

### 2. CẤU TRÚC 10 GIAI ĐOẠN NT219 (BẢN PROPOSAL CÔ ĐỌNG)

| GĐ | Tên giai đoạn | Trình bày chính trong Proposal |
|---|---|---|
| 1 | System Analysis | Nhóm làm gì & làm thế nào (Bảng 1), đặc tả Web thật Nền tảng G, Hình 1 (kiến trúc + `TB-1..4` + `F0..6`). |
| 2 | Assets | Chủ thể/đối thủ và Bảng 2 (8 nhóm tài sản `A1–A8`). |
| 3 | Threat Model | Giả định Dolev-Yao mở rộng và Bảng 3 (9 đe dọa `T1–T9`). |
| 4 | Security Requirements | Bảng 4 (16 yêu cầu `T9-SR-01..16` rút gọn). |
| 5 | Security Solution Architecture | Hình 2 (Đường ống PEP 6 bước) & Định lý 1 chặn trên $O(1)$. |
| 6 | Cryptographic Requirements | 4 yêu cầu hình thức `CR1–CR4` (công thức gọn). |
| 7 | Cryptographic Mechanisms | Hình 3 (Tuần tự DPoP + Cây Merkle RFC 6962), vị từ 7 điều kiện & HMAC cổng. |
| 8 | Implementation | Bảng 5 (6 khối mô-đun phần mềm trên Worker, 8 DO & PostgreSQL RLS). |
| 9 | Security Testing | Hình 4 (Bản đồ 6 kịch bản tấn công & điểm chặn) + Bảng 6 (kết quả PoC 3 tầng). |
| 10 | Evaluation | Phương pháp & 5 nguyên tắc công bằng (Bảng 7), 4 công thức tính toán, Hình 5 (Web thật), Hình 6 (Lab) & lộ trình hoàn thiện cuối kỳ. |
