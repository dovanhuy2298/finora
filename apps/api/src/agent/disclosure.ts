// Privacy disclosure built from the active configuration (never hard-coded per deployment).
// Facts about retention/training come from research/provider-data-retention.md (accessed 2026-12-10);
// anything the research could not verify is labelled as unverified. Pure: no I/O.
import type { LlmConfig, ProviderName } from '../llm/config';

type Env = Record<string, string | undefined>;

export interface ProviderDisclosure {
  provider: ProviderName;
  name: string;
  /** Roles this provider serves, from the active config. */
  roles: ('agent' | 'extract' | 'judge')[];
  /** Specs ("provider:model") that use it. */
  models: string[];
  retention: string;
  training: string;
  /** True when content may be used for model training (or when that depends on a tier we cannot see). */
  trainingRisk: boolean;
  warning: string | null;
}

export interface Disclosure {
  llm: { configured: boolean; sends: string; noOptOut: string; providers: ProviderDisclosure[] };
  search: { enabled: boolean; sends: string; provider: string | null; retention: string | null; training: string | null; warning: string | null; assetNames: string };
  prices: { sends: string; sources: string[] };
  import: { sends: string };
  turnLog: { retentionDays: number; text: string };
}

const FACTS: Record<ProviderName, Omit<ProviderDisclosure, 'provider' | 'roles' | 'models'>> = {
  anthropic: {
    name: 'Anthropic',
    retention: 'Mặc định xóa trong 30 ngày; nội dung vi phạm chính sách sử dụng có thể giữ tới 2 năm. Hai trang chính thức của nhà cung cấp diễn đạt khác nhau, chưa xác minh cái nào áp dụng cho model đang dùng.',
    training: 'Mặc định không dùng dữ liệu API để huấn luyện.',
    trainingRisk: false,
    warning: null,
  },
  openai: {
    name: 'OpenAI',
    retention: 'Nhật ký giám sát lạm dụng giữ tối đa 30 ngày. Mặc định của tham số lưu trạng thái (store) chưa xác minh.',
    training: 'Mặc định không dùng dữ liệu API để huấn luyện.',
    trainingRisk: false,
    warning: null,
  },
  gemini: {
    name: 'Google Gemini',
    retention: 'Bậc trả phí: lưu nhật ký prompt và phản hồi trong "một thời gian giới hạn" (nhật ký dự án tối đa 55 ngày theo mặc định). Bậc miễn phí: điều khoản không nêu thời hạn lưu.',
    training: 'Bậc miễn phí (Free): nội dung gửi đi và phản hồi được Google dùng để cải thiện và phát triển sản phẩm, nhân viên đánh giá có thể đọc. Bậc trả phí: không dùng để huấn luyện.',
    trainingRisk: true,
    warning: 'Nếu khóa Gemini của bạn thuộc bậc miễn phí, ghi chú giao dịch, hồ sơ và số liệu đã che có thể được dùng để huấn luyện. Finora không biết khóa thuộc bậc nào; hãy dùng bậc trả phí nếu muốn tránh điều này.',
  },
  'openai-compatible': {
    name: 'Máy chủ tương thích OpenAI (tự cấu hình)',
    retention: 'Tùy nhà cung cấp máy chủ; chưa nghiên cứu.',
    training: 'Tùy nhà cung cấp máy chủ; chưa nghiên cứu.',
    trainingRisk: false,
    warning: 'Chính sách lưu giữ và huấn luyện phụ thuộc máy chủ bạn trỏ tới; Finora không xác minh được.',
  },
};

const LLM_SENDS = 'Nhà cung cấp LLM nhận câu hỏi, ghi chú giao dịch, hồ sơ đầu tư và các số liệu từ sổ thu chi và danh mục (số tài khoản và số thẻ dài đã được che).';
const NO_OPT_OUT = 'Không có công tắc tắt việc gửi ghi chú giao dịch tới LLM đám mây. Đừng nhập thông tin bạn không muốn gửi ra ngoài.';

export function buildDisclosure(config: LlmConfig | null, env: Env, retentionDays: number): Disclosure {
  const byProvider = new Map<ProviderName, ProviderDisclosure>();
  const add = (spec: { spec: string; provider: ProviderName }, role: 'agent' | 'extract' | 'judge') => {
    let p = byProvider.get(spec.provider);
    if (!p) { p = { provider: spec.provider, ...FACTS[spec.provider], roles: [], models: [] }; byProvider.set(spec.provider, p); }
    if (!p.roles.includes(role)) p.roles.push(role);
    if (!p.models.includes(spec.spec)) p.models.push(spec.spec);
  };
  if (config) {
    config.agentModels.forEach((m) => add(m, 'agent'));
    add(config.extractModel, 'extract');
    // With no LLM_JUDGE_MODEL the judge reuses the agent model, which is already listed.
    if (config.judgeModel) add(config.judgeModel, 'judge');
  }

  const tavily = (env.NEWS_SEARCH_SOURCE ?? '').trim().toLowerCase() === 'tavily';
  const prices: string[] = [];
  if ((env.PRICE_GOLD_SOURCE ?? '').trim()) prices.push('Giá vàng (vang.today)');
  if ((env.PRICE_FX_SOURCE ?? '').trim()) prices.push('Tỷ giá ngoại tệ (Vietcombank)');

  return {
    llm: { configured: !!config, sends: LLM_SENDS, noOptOut: NO_OPT_OUT, providers: [...byProvider.values()] },
    search: {
      enabled: tavily,
      provider: tavily ? 'Tavily' : null,
      sends: tavily
        ? 'Dịch vụ tìm tin chỉ nhận truy vấn bằng tên mã hoặc chủ đề công khai; truy vấn chứa số tiền, ghi chú hay số tài khoản bị chặn trước khi gửi.'
        : 'Chưa bật dịch vụ tìm tin, không có truy vấn nào rời máy.',
      assetNames: tavily ? 'Tên tài sản và tên mã bạn đang nắm giữ có thể rời máy qua truy vấn tìm tin.' : '',
      retention: tavily ? 'Không nêu thời hạn lưu cố định ("thời gian cần thiết để cung cấp và cải thiện dịch vụ"); điều khoản cấp cho Tavily giấy phép vĩnh viễn với nội dung truy vấn.' : null,
      training: tavily ? 'Tavily có thể dùng một phần dữ liệu truy vấn để cải thiện kết quả; chưa xác minh được việc này có áp dụng cho API tìm kiếm hay có tùy chọn tắt.' : null,
      warning: tavily ? 'Dịch vụ tìm tin không nêu thời hạn lưu và có thể dùng truy vấn để huấn luyện. Chỉ tên mã công khai được gửi.' : null,
    },
    prices: {
      sends: 'Nguồn giá chỉ nhận tên tài sản hoặc mã (ví dụ USD, vàng), không nhận số lượng hay số tiền.',
      sources: prices,
    },
    import: { sends: 'Nhập dữ liệu gửi ảnh hóa đơn và bảng sao kê (CSV, Excel, PDF) tới nhà cung cấp LLM để trích xuất. Mật khẩu PDF chỉ dùng trong bộ nhớ để mở file.' },
    turnLog: {
      retentionDays,
      text: retentionDays > 0
        ? `Nhật ký trợ lý lưu tại máy, tối đa ${retentionDays} ngày, không gửi cho nhà cung cấp.`
        : 'Nhật ký trợ lý lưu tại máy, không tự xóa, không gửi cho nhà cung cấp.',
    },
  };
}
