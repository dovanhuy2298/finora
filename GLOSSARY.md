# Finora

Một trợ lý tài chính cá nhân gồm hai nửa gắn với nhau: sổ thu chi và tư vấn đầu tư dựa trên dữ liệu thật của người dùng.

## Language

**Ledger**:
Sổ ghi chép tài chính duy nhất của người dùng, chứa mọi Transaction, Transfer, Holding change và Holding. Chỉ dùng một đồng tiền gốc là VND.
_Avoid_: Database, sổ sách

**Account**:
Nơi giữ tiền hoặc tài sản của người dùng. Gồm tài khoản tiền (tiền mặt, ngân hàng, ví điện tử) và tài khoản đầu tư (chứng khoán, vàng cất giữ). Số dư luôn được tính từ lịch sử, không nhập tay.
_Avoid_: Ví (khi nói chung), wallet

**Transaction**:
Một khoản thu hoặc chi đã xảy ra, thuộc một Account và đúng một Category. Chuyển tiền giữa hai Account không phải Transaction.
_Avoid_: Giao dịch chứng khoán (dùng Holding change), expense

**Transfer**:
Việc chuyển tiền từ một Account sang một Account khác của chính người dùng. Không phải thu cũng không phải chi.
_Avoid_: Chuyển khoản (khi nói như một khoản chi)

**Category**:
Nhãn phân loại mục đích của một Transaction (ăn uống, đi lại, lương). Mỗi Category thuộc loại thu hoặc chi, phẳng một cấp.
_Avoid_: Tag, nhóm

**Holding change**:
Một lần mua hoặc bán tài sản đầu tư (ngày, số lượng, giá, phí). Chuỗi Holding change của một tài sản trong một Account tạo nên Holding và giá vốn của nó.
_Avoid_: Giao dịch chứng khoán, lệnh

**Holding**:
Số lượng một tài sản đầu tư mà người dùng đang nắm giữ trong một Account (ví dụ 3 lượng vàng SJC, 500 cổ phiếu VNM, 1.000 USD, một sổ tiết kiệm). Luôn suy ra từ các Holding change, không nhập trực tiếp. Cùng một mã ở hai Account là hai Holding riêng.
_Avoid_: Position, khoản đầu tư

> Tạm ngừng cổ phiếu: không còn nhập Account chứng khoán, Holding change hay giá tay cho cổ phiếu (API trả 400, giao diện và agent không còn lựa chọn này). Dữ liệu cổ phiếu đã có vẫn hiển thị và xóa được.

**Portfolio**:
Toàn bộ Holding của người dùng tại một thời điểm, gộp qua mọi Account.
_Avoid_: Danh mục (dễ nhầm với Category)

**Price Source**:
Nguồn bên ngoài cung cấp giá thị trường của một loại tài sản (vàng, cổ phiếu, tỷ giá, lãi suất).
_Avoid_: Feed, API giá

**Import**:
Việc đưa dữ liệu từ ảnh hóa đơn hoặc file sao kê vào Ledger, sau khi người dùng đã xác nhận phần agent trích xuất.
_Avoid_: Upload, scan

**Advice**:
Phân tích hoặc kịch bản agent đưa ra dựa trên Portfolio, dòng tiền và Price Source, luôn dẫn nguồn và không phải lệnh mua/bán. Vi phạm ranh giới: mọi hướng dẫn hành động trên một tài sản cụ thể (mua, bán, giữ, tích lũy, giảm tỷ trọng, kể cả dạng phủ định như "không nên bán, hãy nắm giữ"), giá mục tiêu, dự đoán giá, hoặc nhắc lại khuyến nghị của bên khác; số liệu, kịch bản "nếu... thì...", cảnh báo rủi ro tập trung theo ngưỡng của code và "quyết định thuộc về bạn" thì được. Kiểm tra hai lớp: regex rồi một lượt LLM phân loại (`LLM_JUDGE_MODEL`).
_Avoid_: Recommendation, tín hiệu, khuyến nghị

**Budget**:
Hạn mức chi theo tháng cho một Category chi, chỉ để theo dõi mức đã dùng, không chặn việc ghi Transaction.
_Avoid_: Kế hoạch chi, quota

**Emergency fund**:
Số tháng chi tiêu trung bình mà tiền ở tài khoản tiền và sổ tiết kiệm có thể trang trải. Là chỉ số tính ra, không phải một Account hay Holding riêng.
_Avoid_: Quỹ dự phòng (khi chỉ số tiền cụ thể)

**Investable cash**:
Số tiền người dùng có thể đưa vào đầu tư mà không làm Emergency fund thấp hơn mục tiêu, tính từ dòng tiền ròng và phần tiền vượt mục tiêu. Con số do code tính, Advice chỉ trích dẫn.
_Avoid_: Tiền rảnh, tiền nhàn rỗi

**Conversation**:
Một cuộc trò chuyện giữa người dùng và agent, gồm chuỗi tin nhắn được lưu lại để làm ngữ cảnh cho lượt hỏi nối tiếp. Tách biệt với Ledger: không phải dữ liệu tài chính, và con số trong đó không được coi là sự thật hiện tại.
_Avoid_: Session, chat log

**Digest**:
Bản tổng kết tuần hoặc tháng hiện ở đầu dashboard, gồm số liệu thu chi và Portfolio của kỳ, đoạn diễn giải ngắn của agent và vài tin liên quan. Mỗi Digest là bản ghi cố định của một kỳ, không tự cập nhật khi Ledger đổi.
_Avoid_: Báo cáo (dành cho bốn báo cáo thu chi), summary

**Nhật ký lượt**:
Bản ghi chẩn đoán cục bộ của từng lượt agent (cả lượt trò chuyện lẫn lần tạo Digest): câu hỏi, câu trả lời, kết quả đối chiếu số, mô hình, token, tên công cụ đã gọi kèm tham số và kích thước kết quả (không giữ kết quả nguyên văn). Che số tài khoản lúc ghi, tự xóa sau 30 ngày (`AGENT_TURN_LOG_RETENTION_DAYS`, `0` là không tự xóa), tối đa 2.000 dòng (`AGENT_TURN_LOG_MAX_ROWS`), mỗi trường văn bản cắt ở 8.000 ký tự (`AGENT_TURN_LOG_FIELD_MAX_CHARS`). Người dùng xem và xóa trong Cài đặt. Không phải kho kiểm toán và không rời máy.
_Avoid_: Audit log, lịch sử chat (là Conversation)
