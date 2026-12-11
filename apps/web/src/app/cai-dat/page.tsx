import { PageTitle, Card } from '@/components/ui';
import { DisclosureBlock } from '@/components/disclosure';
import { InvestmentProfile } from '@/components/investment-profile';
import { TurnLog } from '@/components/turn-log';

export default function Settings() {
  return (
    <>
      <PageTitle title="Cài đặt" sub="Lưu ý về dữ liệu và bảo mật" />
      <DisclosureBlock />
      <InvestmentProfile />
      <TurnLog />
      <Card title="Chưa có xác thực">
        <p className="m-0">Finora chưa có đăng nhập: ai truy cập được địa chỉ này đều đọc và sửa được toàn bộ sổ thu chi. Chỉ chạy trên máy của bạn (localhost) và thêm xác thực trước khi mở ra ngoài.</p>
      </Card>
      <Card title="Trợ lý không phải cố vấn đầu tư">
        <p className="m-0">Phân tích của trợ lý dựa trên dữ liệu của bạn và luôn dẫn nguồn. Trợ lý không đưa lệnh mua/bán và không dự đoán giá.</p>
      </Card>
    </>
  );
}
