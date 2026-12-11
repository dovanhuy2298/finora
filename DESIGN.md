# DESIGN.md — Quy ước thiết kế UI của Finora

Agent PHẢI đọc file này trước khi tạo hoặc sửa bất kỳ giao diện nào (`apps/web`). Mục tiêu: màn hình mới trông và hoạt động giống màn hình cũ mà không cần hỏi lại.

Nguồn sự thật cho giá trị nằm ở `apps/web/src/app/globals.css` (token). File này giải thích **cách dùng**. Nếu hai nơi mâu thuẫn, sửa cho khớp rồi ghi vào ticket.

## 1. Nguyên tắc

1. **Một font duy nhất: Inter** (`--font-sans`, fallback `system-ui, sans-serif`). Không serif, không monospace. Số dùng `tabular-nums` (đã bật cho `body`). Muốn font khác phải có CR.
2. **shadcn/ui trước**. Cần UI gì thì dùng component trong `components/ui/` (thêm bằng `npx shadcn@latest add <tên>` chạy trong `apps/web`). Chỉ tự viết khi shadcn không có, và đặt ở `components/` (xem mục 5).
3. **Chỉ chỉnh bằng token**. Không hex, không `px` tuỳ hứng, không `style={{ fontSize }}`. Dùng class Tailwind theo token (`text-muted-foreground`, `bg-card`, `rounded-xl`…).
4. **Tiếng Việt có dấu cho mọi chữ người dùng thấy**; mã, tên biến, commit bằng tiếng Anh.
5. **Hỗ trợ dark mode** (theo `prefers-color-scheme`). Chỉ dùng token màu để tự đổi theo theme.
6. Màn hình mới = ghép từ mục 5 và 6. Không phát minh kiểu mới nếu mẫu có sẵn đã đủ.

## 2. Type scale

Mỗi vai trò có một cỡ chữ cố định. Không dùng cỡ khác.

| Vai trò | Class Tailwind | Dùng cho |
|---|---|---|
| Tiêu đề trang | `text-2xl font-semibold` | `PageTitle`, một lần mỗi trang |
| Tiêu đề mục | `text-base font-semibold` | tiêu đề section, tiêu đề Dialog |
| Tiêu đề thẻ | `text-[13px] font-medium text-muted-foreground` | tiêu đề `Card` |
| Số KPI | `text-[26px] font-semibold` | số lớn trong thẻ KPI |
| Thân | `text-sm` (14px) | nội dung, ô bảng, input |
| Chú thích | `text-xs text-muted-foreground` (12px) | phụ đề, nhãn field, ghi chú |
| Chip/Badge | `text-[11px]` | Badge, gợi ý nhanh |

Tiêu đề thẻ, KPI và chú thích đã có component, nên đừng gõ lại class (mục 5).

## 3. Màu

Chỉ dùng token, định nghĩa ở `:root` trong `globals.css`:

| Token | Ý nghĩa | Tailwind |
|---|---|---|
| `--background` / `--foreground` | nền trang / chữ chính | `bg-background text-foreground` |
| `--card` | nền thẻ, popover | `bg-card` |
| `--muted` / `--muted-foreground` | nền phụ (sidebar, bubble người dùng) / chữ phụ | `bg-muted text-muted-foreground` |
| `--primary` | hành động chính, link nhấn, tab đang chọn (cam đất) | `bg-primary text-primary-foreground` |
| `--border`, `--input`, `--ring` | viền, viền input, vòng focus | `border`, `ring-ring` |
| `--destructive` | xoá, lỗi | `text-destructive`, `variant="destructive"` |
| `--pos` / `--neg` / `--warn` | tiền lên/dương, xuống/âm, cảnh báo | `text-pos` `text-neg` `text-warn` |
| `--c1`…`--c6` | màu biểu đồ theo thứ tự | `var(--c1)` trong SVG/chart |

Quy tắc:
- Số dương/âm trong tài chính: `text-pos` / `text-neg`. Không dùng đỏ/xanh tự chọn.
- Không dùng màu chỉ để truyền thông tin: kèm dấu `+`/`−` hoặc nhãn chữ (a11y).
- Thêm màu mới = thêm token ở `:root` (cả bản dark) rồi ghi vào bảng này.

## 4. Spacing, radius, shadow

- Khoảng cách theo thang 4px của Tailwind: chỉ `gap-2` (8), `gap-3` (12), `gap-4` (16), `gap-6` (24). Padding thẻ `p-4`; padding trang `px-8 py-7` (desktop), `p-4` (≤800px).
- Radius: dùng `--radius` (10px). Input/Button `rounded-md`, Card/Dialog `rounded-xl`, pill/Badge `rounded-full`.
- Shadow: chỉ thẻ (`shadow-xs`) và lớp phủ (Dialog, drawer). Không đổ bóng thêm.

## 5. Component dùng chung

### Từ shadcn (`components/ui/`)

| Cần | Dùng |
|---|---|
| Nút | `Button` — `default` (hành động chính, tối đa 1 mỗi vùng), `outline` (phụ), `ghost`/`link` (nhẹ), `destructive` (xoá) |
| Thẻ | `Card`, `CardHeader`, `CardTitle`, `CardContent` |
| Ô nhập | `Input`, `Textarea`, `Select`, luôn kèm `Label` |
| Bảng | `Table` (+ `TableHeader`, `TableRow`, `TableCell`…) |
| Tab / lọc | `Tabs` |
| Nhãn nhỏ | `Badge` |
| Hộp thoại | `Dialog` (form), `AlertDialog` (xác nhận xoá/việc không hoàn tác được) |
| Thông báo | `sonner` — `toast.success(...)`, `toast.error(...)`; `<Toaster />` đã có trong `layout.tsx` |
| Đang tải | `Skeleton` |

### Tự viết (shadcn không có) — `components/`

`ui.tsx` (`PageTitle`, `Kpi`, `Field`, `Loading`, `Form`), `charts.tsx` (biểu đồ SVG), `chat-panel.tsx`, `digest-card.tsx`, `tool-steps.tsx` (`AgentSteps`: timeline suy nghĩ và công cụ của một lượt trợ lý; mở khi đang chạy, thu gọn thành một dòng tóm tắt sau đó, mỗi dòng bấm để xem chi tiết), `budget-banner.tsx` (cảnh báo ngân sách token từ 80%, dùng ở chat và bản tổng kết), `turn-log.tsx` ("Nhật ký trợ lý" trong Cài đặt: danh sách, chi tiết, xóa), `disclosure.tsx` ("Dữ liệu rời khỏi máy này" trong Cài đặt), `investment-profile.tsx` (hồ sơ đầu tư, thẻ duyệt đề xuất kèm nguồn, dòng bị loại kèm lý do), `holdings-table.tsx`, `shell.tsx`.

### Khai báo component mới

1. Tìm trong shadcn trước (`npx shadcn@latest add`), rồi mới viết tay.
2. Component tái dùng ≥ 2 nơi thì đặt trong `components/`, nhận `className` và merge bằng `cn()` (`@/lib/utils`).
3. Chỉ dùng token và type scale ở trên. Dùng `cva` cho biến thể.
4. Ghi một dòng vào bảng này.

## 6. Mẫu CRUD chuẩn

Mọi màn hình quản lý dữ liệu theo đúng khung này:

1. **Trang** = `PageTitle` (+ mô tả ngắn) → vùng lọc/tab (nếu có) → `Card` chứa `Table`. Nút hành động chính "Thêm …" đặt ở góc phải trên cùng của `Card`.
2. **Danh sách**: cột số căn phải, cột chữ căn trái. Mỗi dòng có hành động "Sửa" (`Button variant="ghost"`) và "Xoá" (`Button variant="ghost"` màu destructive).
3. **Thêm / Sửa**: mở `Dialog` chứa form (`Label` + `Input`). Nút `Lưu` (default) và `Huỷ` (outline). Khi lưu thì disable nút và đổi chữ thành "Đang lưu…".
4. **Xoá**: luôn qua `AlertDialog` xác nhận, nút xác nhận là `destructive`.
5. **Sau khi thao tác**: đóng dialog, làm mới danh sách, hiện `toast` (mục 7).
6. **Trạng thái**:
   - Đang tải: `Skeleton` có hình dạng gần bảng. Không để màn hình trống.
   - Trống: một câu giải thích + nút hành động chính (mục 7). Ngoại lệ: danh sách chỉ do hệ thống ghi (Nhật ký trợ lý) không có nút thêm, câu giải thích nói rõ vì sao.
   - Lỗi tải: dòng `text-destructive` kèm nút "Thử lại".
   - Lỗi khi lưu: hiện lỗi ngay trong form (`role="alert"`) **và** giữ dialog mở. Không đóng dialog khi lỗi.
7. Form dùng chung `Form` trong `ui.tsx` (xử lý busy + lỗi), `Field` cho nhãn + ô nhập.

## 7. Message chuẩn (tiếng Việt)

| Tình huống | Mẫu |
|---|---|
| Thêm thành công | `Đã thêm {đối tượng}.` |
| Sửa thành công | `Đã cập nhật {đối tượng}.` |
| Xoá thành công | `Đã xoá {đối tượng}.` |
| Lỗi tải | `Không tải được dữ liệu: {lý do}` + nút `Thử lại` |
| Lỗi lưu | `Không lưu được: {lý do}` |
| Lỗi chung | `Có lỗi xảy ra. Vui lòng thử lại.` |
| Xác nhận xoá | Tiêu đề `Xoá {đối tượng}?`, mô tả `Hành động này không thể hoàn tác.`, nút `Xoá` / `Huỷ` |
| Trống | `Chưa có {đối tượng}.` + `Thêm {đối tượng} đầu tiên` |
| Bắt buộc | `Vui lòng nhập {tên trường}.` |
| Không hợp lệ | `{Tên trường} không hợp lệ.` |
| Đang tải/lưu | `Đang tải…` / `Đang lưu…` |

Giọng văn: ngắn, trung tính, không dấu chấm than, không đổ lỗi cho người dùng. Lỗi phải nói được nguyên nhân hoặc cách xử lý tiếp theo.

## 7b. Thuật ngữ trên UI (Việt hoá)

Code, API và `GLOSSARY.md` giữ thuật ngữ tiếng Anh. Mọi chữ người dùng thấy dùng tiếng Việt theo bảng này. Không để lẫn tiếng Anh trong câu tiếng Việt.

| Thuật ngữ (code/GLOSSARY) | Hiển thị trên UI |
|---|---|
| Ledger | sổ thu chi |
| Account | tài khoản |
| Transaction | giao dịch |
| Transfer | lần chuyển tiền |
| Category | hạng mục |
| Holding | tài sản nắm giữ |
| Holding change | lần mua/bán |
| Portfolio | danh mục đầu tư (không dùng "danh mục" trơn, dễ nhầm với hạng mục) |
| Price Source | nguồn giá |
| Budget | ngân sách |
| Digest | bản tổng kết |
| Emergency fund | quỹ khẩn cấp |
| Investable cash | tiền có thể đầu tư |
| Import | nhập dữ liệu |
| Agent | trợ lý |

Viết hoa chữ đầu khi đứng đầu nhãn hoặc câu, còn lại viết thường. Không nêu tên model: dùng "Trợ lý thông minh". Ngoại lệ được phép: bảng Nhật ký trợ lý (`turn-log.tsx`, cột "Mô hình") và thẻ "Dữ liệu rời khỏi máy này" (`disclosure.tsx`), vì người dùng cần biết chính xác dữ liệu đi đâu.

## 8. Định dạng dữ liệu

Luôn dùng hàm trong `apps/web/src/lib/format.ts`, không tự `toLocaleString`:

| Dữ liệu | Hàm | Ví dụ |
|---|---|---|
| Tiền | `vnd(n)` | `421.663.534 ₫` |
| Tiền rút gọn (biểu đồ, thẻ nhỏ) | `short(n)` | `842 tr`, `1,5 tỷ` |
| Số lượng | `qty(n)` | `0,5` |
| Phần trăm | `pct(n)` | `+3,2%` |
| Ngày | `dmy(iso)` | `02/12/2026` |
| Ngày giờ (giờ máy) | `dmyHm(iso)` | `02/12/2026 15:05` |

Số âm/dương theo mục 3. Giá trị thiếu hiển thị `—`.

## 9. Responsive và a11y

- Breakpoint: ≤1200px thì rail chat thành drawer; ≤800px thì sidebar thành drawer và các hàng xếp dọc. Không thêm breakpoint mới.
- Mọi ô nhập có `Label`; icon-button có `aria-label`; bảng có `aria-label`.
- Focus nhìn thấy được (vòng `ring`, shadcn đã có sẵn). Không tắt outline.
- Vùng bấm tối thiểu ~32px. Độ tương phản chữ trên nền đạt WCAG AA.

## 10. Checklist cho agent trước khi làm màn hình mới

- [ ] Đã đọc file này.
- [ ] Mọi thành phần đến từ `components/ui/` hoặc `components/`; không CSS tự đặt tên mới.
- [ ] Không hex, không `style={{ fontSize | fontFamily | color }}`; chỉ token và type scale.
- [ ] Dữ liệu dạng danh sách theo mẫu CRUD (mục 6), đủ 4 trạng thái: tải, trống, lỗi, có dữ liệu.
- [ ] Message theo bảng mục 7; số/ngày qua `format.ts`.
- [ ] Kiểm tra dark mode và ≤800px.
- [ ] `tsc --noEmit` và `npm run build -w @finora/web` pass.
