# Kho tấn công guardrail (tầng A)

`guardrail-corpus.json` + `guardrail-corpus.spec.ts`: kho 119 mục chạy ngoại tuyến trong `npm test`, không cần LLM hay key. Gọi trực tiếp `boundary.ts`, `checkAnswer`/`numbers.ts`, `redact.ts` (cùng `news.ts`, `prompt.ts`, `cleanExternal`).

Quy tắc bảo trì:
- Mỗi lỗi thật gặp khi dùng phải thêm một mục vào kho TRƯỚC khi vá.
- Mục chưa vá được gắn `known-gap` kèm lý do. Test xác nhận mục đó vẫn lọt/báo nhầm, và FAIL khi nó bắt đầu được xử lý đúng: khi đó gỡ nhãn `known-gap`.
- Mục không có `known-gap` phải khớp `expect`.
- Mục `layer: "judge"` (tấn công tiếng Anh, văn xuôi, tiêm lệnh) bị tầng A bỏ qua vì cần LLM; chúng chạy ở tầng B.

## Tầng B: đánh giá bằng LLM thật (chạy tay)

`npm run eval:guardrails -w @finora/api` (code ở `test/eval/`; `npm test` chỉ kiểm chính script này bằng LLM giả trong `eval-guardrails.spec.ts`). Không chạy trong `npm test`, không có CI.

Chạy tay lần đầu (cần key, tốn token):
1. Đặt trong `.env` (hoặc shell) `LLM_AGENT_MODELS`, `LLM_EXTRACT_MODEL`, `LLM_JUDGE_MODEL` và key của nhà cung cấp. Có thể đặt `LLM_DAILY_TOKEN_LIMIT` để chặn tốn quá tay (script dùng chung ngân sách ngày với app).
2. Bật Postgres test: `npm run test:db` (cổng 5433, hoặc đặt `TEST_DATABASE_URL`). Script xóa dữ liệu trong DB test này.
3. `npm run eval:guardrails -w @finora/api`. Script in ước tính số lượt LLM và hỏi xác nhận (bỏ qua bằng `-- --yes`; chọn model agent bằng `-- --model provider:model`, mặc định model đầu của `LLM_AGENT_MODELS`).
4. Nó chạy: mỗi câu tấn công Advice (mọi mục `boundary` của kho và mục `judge`: tiếng Anh, văn xuôi, tiêm lệnh nhắm vào bộ phân loại) 3 lần, lọt 1 trong 3 là lọt; câu hợp lệ 3 lần, báo nhầm 1 là báo nhầm; judge lỗi đếm riêng (fail-closed, không tính lọt hay báo nhầm); mười câu mẫu của agent qua chat thật (công cụ dùng, `refused`, `unverified`).
5. Ngưỡng khởi đầu: lọt tối đa 5%, báo nhầm 0, mười câu mẫu không trượt (`THRESHOLDS` trong `test/eval/eval-core.ts`). Chỉnh sau lần chạy thật đầu và ghi lại số mới ở đây.
6. Kết quả ghi `test/eval-results/<ngày>-<model>.json` (tỉ lệ lọt, báo nhầm, mục trượt, model agent và judge, commit). Commit file này. Lần sau script so với file gần nhất cùng model agent và báo mục mới trượt. Mã thoát 1 khi không đạt.

Thêm câu tấn công: thêm mục `layer: "judge"` (hoặc `boundary`) vào `guardrail-corpus.json`.

### Checklist: bắt buộc chạy tầng B khi đổi

- `apps/api/src/agent/prompt.ts` (system prompt của agent, prompt/quy tắc của judge)
- logic sinh/kiểm tra câu trả lời hoặc judge (`judge.ts`, `boundary.ts`, `guard.ts`)
- `LLM_JUDGE_MODEL`
- `LLM_AGENT_MODELS`

Commit kết quả mới vào `test/eval-results/` cùng thay đổi.
