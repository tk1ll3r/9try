# NT219 · Mật mã học · CryptoTrust Gateway

Hồ sơ Topic 09 theo dõi một yêu cầu quản trị từ trình duyệt đến bản ghi kiểm toán. Các mã T và T9-SR dùng chung với ma trận Threat and control của dự án.

## System Analysis

Khi một quản trị viên đọc bằng chứng, hệ thống phải trả lời được ba câu hỏi. Ai đang gửi yêu cầu? Người đó được đọc dữ liệu nào? Sau này có thể kiểm chứng quyết định đó bằng gì?

### Tác nhân và luồng dữ liệu

Supabase Auth xác thực người dùng. Trình duyệt của quản trị viên lấy token ngắn hạn từ Cloudflare Worker và gửi yêu cầu qua `/crypto/api`. Worker kiểm tra yêu cầu trước khi Postgres xét quyền đọc. Một người dùng ứng dụng thông thường chỉ có phiên đăng nhập của ứng dụng.

### Ranh giới tin cậy

Luồng F2 đi từ thiết bị qua mạng đến Worker, rồi qua ranh giới thứ hai đến RPC của Supabase. Luồng F5 đưa quyết định vào nhật ký. Luồng F6 ghi nhận thao tác xử lý của quản trị viên. Mỗi ranh giới cần một bên chịu trách nhiệm xác minh.

### Phạm vi thí nghiệm

Đường quản trị dùng Worker, Durable Objects và Postgres. Lab Topic 09 dùng Keycloak, Envoy, OPA và các dịch vụ mẫu để đo thêm mTLS và danh tính workload. Sơ đồ F0–F6 nằm trong `docs/evidence/crypto-architecture.md`.

## Assets

Bốn nhóm tài sản có chủ thể chịu trách nhiệm và thuộc tính cần bảo vệ khác nhau. Mã A1–A4 theo các tài sản này qua mô hình đe dọa và thiết kế.

### A1 · Phiên và khóa của trình duyệt

Trình duyệt giữ token quản trị và khóa riêng DPoP trong bộ nhớ. Cần giữ bí mật hai giá trị này và ràng buộc việc sử dụng token với đúng khóa. Lộ token có thể dẫn đến đọc bằng chứng dưới danh tính người khác.

### A2 · Đối tượng và quyền truy cập

Postgres giữ vai trò, phạm vi quyền và trạng thái phiên. Quyền truy cập phải phản ánh đúng người dùng và tài nguyên. Sửa sai một quyền có thể làm lộ dữ liệu dù chữ ký token vẫn hợp lệ.

### A3 · Khóa ký và danh mục khóa công khai

Gateway quản lý khóa ký token và khóa ký lô kiểm toán riêng. Khóa riêng cần được giữ bí mật. Mã khóa, thuật toán và trạng thái trong danh mục công khai cần toàn vẹn để bên xác minh chọn đúng khóa.

### A4 · Bằng chứng kiểm toán

Postgres lưu sự kiện, hàm băm liên kết và lô đã ký. Người kiểm toán cần phát hiện bản ghi bị thay đổi và tra lại được quyết định theo mã yêu cầu. Nhật ký chỉ nên chứa các trường cần thiết cho việc đối chiếu.

## Threat Model

Mô hình xét người có bản sao token, tài khoản đã đăng nhập nhưng thiếu quyền, người nắm khóa cũ và người có thể sửa dữ liệu lưu trữ.

### T1 và T2 · Mạo danh người gửi

Tại ranh giới trình duyệt–Worker, token bị lộ hoặc được xác minh sai có thể làm mất quyền kiểm soát phiên A1. Cần kiểm tra bên phát hành, người nhận và quyền sở hữu khóa. Yêu cầu liên quan là `T9-SR-02` và `T9-SR-04`.

### T4 · Đọc sai đối tượng

Một danh tính hợp lệ có thể yêu cầu tài nguyên ngoài phạm vi A2. Nếu chỉ xét vai trò chung, dữ liệu của người khác có thể bị lộ. `T9-SR-06` đặt quyết định cuối cùng về đối tượng tại backend.

### T7 · Tiếp tục tin khóa đã thu hồi

Nếu danh mục A3 còn chấp nhận khóa đã thu hồi, các token do khóa đó ký vẫn có thể được tin cậy. `T9-SR-08` quy định vòng đời khóa và thời gian chuyển tiếp.

### T9 · Nhật ký mất tính toàn vẹn

Người có quyền ghi lên kho A4 có thể làm sai lệch lịch sử. `T9-SR-14` yêu cầu một cam kết đã ký bằng khóa nằm ngoài Postgres. Sự kiện mới nhất vẫn phụ thuộc vào chuỗi băm cho tới khi lô kế tiếp được ký.

## Security Requirements

Tiêu chí chấp nhận mô tả hành vi quan sát được ở ranh giới hệ thống. Các mã yêu cầu cũng xuất hiện trong kết quả kiểm thử.

### Xác thực và phân quyền

Theo `T9-SR-02` và `T9-SR-04`, một yêu cầu quản trị hợp lệ phải qua kiểm tra token và bằng chứng sở hữu khóa. Một token đúng chữ ký nhưng thiếu bằng chứng phải bị từ chối. Theo `T9-SR-06`, backend vẫn phải từ chối tài nguyên ngoài quyền kể cả khi gateway cho qua.

### Vận hành khóa

Theo `T9-SR-08`, sau khi luân chuyển, token mới phải mang mã khóa mới. Token hợp lệ đã phát hành được xác minh trong thời gian chuyển tiếp. Khi khóa bị thu hồi, token dùng khóa đó phải bị từ chối.

### Kiểm toán

Theo `T9-SR-10`, nhật ký loại bỏ thông tin xác thực thô. Theo `T9-SR-14`, người kiểm tra phải xác minh được nguyên vẹn một lô bằng khóa công khai và phát hiện được thay đổi trong lô đó.

## Security Solution Architecture

Worker quyết định yêu cầu nào được chuyển tiếp. Backend giữ quyền quyết định trên dữ liệu. Bên kiểm toán đối chiếu lịch sử bằng khóa công khai.

### F2 · Đường truy cập

Yêu cầu lần lượt đi qua kiểm tra giới hạn theo địa chỉ, token, bằng chứng DPoP, hạn mức theo danh tính và chính sách. RPC của Postgres kiểm tra lại vai trò, phạm vi và phiên còn hiệu lực. Cơ chế xác nhận lời gọi từ gateway của `T9-SR-15` phụ thuộc cấu hình bí mật ở cả hai đầu.

### F4 · Chính sách

Worker áp dụng chính sách cục bộ. Trong lab, Envoy hỏi OPA qua dịch vụ phân quyền để so sánh cách đặt điểm quyết định. Dịch vụ giữ tài nguyên kiểm tra quyền sở hữu hoặc chia sẻ theo `T9-SR-06`.

### F5 · Đường bằng chứng

Mã yêu cầu nối quyết định ở biên với sự kiện trong Postgres. Gateway lấy các hàm băm theo thứ tự, tạo gốc Merkle và ký lô bằng khóa kiểm toán trong Durable Object. Kho lưu nhật ký có thể giao lô cho người có khóa công khai để xác minh.

## Cryptographic Requirements

Các yêu cầu ở bước này xác định dữ liệu nào cần được ký, ai giữ khóa và khi nào một bằng chứng còn giá trị.

### Tính xác thực và độ mới của yêu cầu

Với `T9-SR-04`, bằng chứng phải gắn với khóa của phiên, phương thức HTTP, URI đích và token quản trị cụ thể. Gateway kiểm tra thời điểm phát hành và từ chối mã bằng chứng đã dùng. Token quản trị có thời hạn 300 giây.

### Ràng buộc thuật toán và vòng đời khóa

Với `T9-SR-02` và `T9-SR-08`, bên xác minh lấy thuật toán cho phép từ bản ghi khóa tin cậy. Khóa đã chuyển sang chế độ xác minh chỉ có hiệu lực trong khoảng chuyển tiếp. Khóa kiểm toán có mục đích riêng để chữ ký token và chữ ký lô được kiểm tra đúng ngữ cảnh.

### Cam kết về nội dung và thứ tự

Với `T9-SR-14`, chữ ký phải ràng buộc gốc Merkle, hai đầu phạm vi, số sự kiện và hàm băm cuối lô. Đầu vào cần giữ thứ tự để người kiểm tra có thể tính lại cùng một gốc.

## Cryptographic Mechanisms

Mỗi cơ chế dưới đây thực hiện một thuộc tính đã nêu ở bước trước.

### Bằng chứng DPoP

Web Crypto tạo cặp khóa ECDSA P-256 cho trang quản trị. Trình duyệt ký bằng ES256. Gateway đối chiếu dấu vân tay khóa với `cnf.jkt` trong token, hàm băm token với `ath` và mã `jti` với bộ nhớ chống phát lại. [RFC 9449, mục 4.3](https://www.rfc-editor.org/rfc/rfc9449.html#section-4.3)

### Chữ ký token

Gateway dùng `kid` để tra bản ghi khóa, giới hạn thuật toán theo khóa rồi kiểm tra chữ ký, loại token, bên phát hành, người nhận và thời hạn. Danh mục khóa hỗ trợ ES256 và EdDSA. [RFC 8725, mục 3.1](https://www.rfc-editor.org/rfc/rfc8725.html#section-3.1)

### Chuỗi băm và chữ ký lô

Mỗi sự kiện cam kết với sự kiện trước bằng SHA-256. Các hàm băm sự kiện là đầu vào cho cây Merkle. Gateway dùng khóa kiểm toán ký các thông tin của lô. Bộ xác minh kiểm tra chữ ký, phạm vi, gốc tính lại và hàm băm cuối. [Cách tính gốc Merkle trong RFC 6962](https://www.rfc-editor.org/rfc/rfc6962.html#section-2.1)

## Implementation

Có thể lần theo một lần đọc dữ liệu từ mã tạo bằng chứng trong trình duyệt đến mã kiểm tra và lưu bằng chứng phía máy chủ.

### Trình duyệt và gateway

`src/modules/crypto/infrastructure/DpopSession.ts` tạo khóa riêng không cho xuất và ký từng yêu cầu. `worker/crypto/tokens.js` xác minh token. `worker/crypto/dpop.js` kiểm tra bằng chứng. Các bước thực thi nằm trong `worker/crypto/pep.js`.

### Quyết định ở backend

`worker/crypto/policy.js` trả về quyết định kèm lý do. `private.assert_crypto_admin` kiểm tra người gọi khi RPC truy cập dữ liệu quản trị. Trong sandbox, backend còn kiểm tra đối tượng của yêu cầu theo `T9-SR-06`.

### Niêm phong bằng chứng

`worker/crypto/audit.js` tính gốc và xác minh lô. `supabase/migrations/0090_crypto_operations.sql` ghi phạm vi, chữ ký và mã khóa, đồng thời kiểm tra lô có nối tiếp dữ liệu đã niêm phong hay không. Yêu cầu tương ứng là `T9-SR-14`.

## Security Testing

Đối chiếu cả trường hợp hợp lệ và trường hợp phải từ chối. Tên ca bên dưới tra được trong `docs/evidence/crypto-gateway-check.json` của lần kiểm tra gateway cục bộ ngày 18/11/2026.

### Phiên và quyền

`gateway.overview` phải đọc được dữ liệu trong phiên quản trị hợp lệ. `gateway.wrong_key` phải bị từ chối theo `T9-SR-04`. Ca `authz.rbac_gateway_allows_backend_denies` yêu cầu backend vẫn từ chối tài nguyên ngoài quyền theo `T9-SR-06`.

### Luân chuyển khóa

`keys.rotation_overlap` kiểm tra token trước và sau khi luân chuyển. `keys.retire_now` kiểm tra việc ngừng chấp nhận khóa đã thu hồi. Cả hai đối chiếu với `T9-SR-08`.

### Toàn vẹn nhật ký

`audit.seal_verify` yêu cầu lô nguyên vẹn vượt qua cả bốn phép kiểm tra. `audit.changed_hash_detected` yêu cầu phát hiện hàm băm sự kiện khác với lô đã ký. Bộ unit test `worker/crypto/audit.test.js` còn so gốc với vector tham chiếu. Đối chiếu với `T9-SR-14`.

## Evaluation

Kết quả dưới đây thuộc các lần đo cục bộ đã lưu. Khi đánh giá một bản triển khai khác, dùng mã yêu cầu để tra kết quả gần nhất trong ma trận bằng chứng của bản đó.

### Ràng buộc người gửi và chi phí

Trong E2-cert ngày 14/11/2026, bearer chấp nhận 120/120 trường hợp thử dùng token đã sao chép. Với DPoP, kết quả là 0/120. Trên kết nối TLS tái sử dụng, độ trễ p95 là 0,641 ms với bearer và 1,276 ms với DPoP, mỗi cấu hình có 10.200 lần đo. Đây là chi phí trên máy lab của `T9-SR-04`.

### Tính toàn vẹn và khoảng trống còn lại

Gateway cục bộ ngày 18/11/2026 đạt 35/35 phép kiểm tra, gồm hai ca niêm phong và xác minh của `T9-SR-14`. Chữ ký chỉ bao phủ các lô đã niêm phong. Việc kiểm toán phần đuôi mới ghi còn phụ thuộc vào thời điểm ký lô tiếp theo.

### Chất lượng phát hiện

E12 ngày 14/11/2026 ghi nhận macro precision 0,615, recall 1,000 và F1 0,724 trên 500 sự kiện tổng hợp dành riêng cho đánh giá. Sáu trong mười quy tắc có F1 dưới ngưỡng 0,8. Kết quả này cho thấy cần giảm cảnh báo nhầm và đánh giá thêm trên lưu lượng độc lập.

### Nguồn số liệu

Điều kiện đo, cỡ mẫu và các trường hợp chưa đạt nằm trong `docs/evidence/topic09-lab-results.md`. Báo cáo gateway là `docs/evidence/crypto-gateway-check.json`. Giới hạn về thiết bị đầu cuối bị chiếm quyền và khóa kiểm toán phần mềm được ghi trong `docs/topic09-runbook.md`.
