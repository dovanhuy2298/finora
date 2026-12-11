'use client';
import { useApi } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, Muted, SubTitle } from '@/components/ui';

interface Provider {
  provider: string; name: string; roles: string[]; models: string[];
  retention: string; training: string; trainingRisk: boolean; warning: string | null;
}
interface Disclosure {
  llm: { configured: boolean; sends: string; noOptOut: string; providers: Provider[] };
  search: { enabled: boolean; sends: string; provider: string | null; retention: string | null; training: string | null; warning: string | null; assetNames: string };
  prices: { sends: string; sources: string[] };
  import: { sends: string };
  turnLog: { retentionDays: number; text: string };
}

const ROLE: Record<string, string> = { agent: 'trợ lý', extract: 'nhập dữ liệu', judge: 'kiểm tra lời khuyên' };

/** Warning line: a text label plus colour, so the signal never rests on colour alone. */
function Warn({ children }: { children: string }) {
  return <p className="m-0 mt-2 text-sm text-warn" role="note"><strong className="font-semibold">Cảnh báo: </strong>{children}</p>;
}

/** What leaves this machine, built by the api from the active configuration. */
export function DisclosureBlock() {
  const { data: d, error, loading, reload } = useApi<Disclosure>('/agent/disclosure');
  return (
    <Card title="Dữ liệu rời khỏi máy này">
      {error && (
        <div className="flex items-center gap-3 text-sm text-destructive" role="alert">
          Không tải được dữ liệu: {error}
          <Button variant="outline" size="sm" onClick={reload}>Thử lại</Button>
        </div>
      )}
      {!error && loading && !d && <div className="grid gap-2" aria-label="Đang tải…"><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-3/4" /><Skeleton className="h-5 w-full" /></div>}
      {d && (
        <div className="text-sm">
          <SubTitle className="mt-0">Nhà cung cấp LLM (đám mây)</SubTitle>
          {!d.llm.configured && <p className="m-0 mt-1">Chưa cấu hình nhà cung cấp LLM, trợ lý và nhập dữ liệu bằng LLM chưa dùng được và chưa có gì được gửi đi.</p>}
          {d.llm.configured && <p className="m-0 mt-1">{d.llm.sends}</p>}
          {d.llm.configured && <p className="m-0 mt-1">{d.llm.noOptOut}</p>}
          {d.llm.providers.map((p) => (
            <div key={p.provider} className="mt-3 rounded-xl border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{p.name}</span>
                {p.roles.map((r) => <Badge key={r} variant="outline">{ROLE[r] ?? r}</Badge>)}
              </div>
              <p className="m-0 mt-2"><span className="text-muted-foreground">Lưu giữ: </span>{p.retention}</p>
              <p className="m-0 mt-1"><span className="text-muted-foreground">Huấn luyện: </span>{p.training}</p>
              {p.warning && <Warn>{p.warning}</Warn>}
            </div>
          ))}

          <SubTitle>Dịch vụ tìm tin</SubTitle>
          <p className="m-0 mt-1">{d.search.sends}</p>
          {d.search.enabled && (
            <>
              <p className="m-0 mt-1">{d.search.assetNames}</p>
              <p className="m-0 mt-1"><span className="text-muted-foreground">{d.search.provider}, lưu giữ: </span>{d.search.retention}</p>
              <p className="m-0 mt-1"><span className="text-muted-foreground">{d.search.provider}, huấn luyện: </span>{d.search.training}</p>
              {d.search.warning && <Warn>{d.search.warning}</Warn>}
            </>
          )}

          <SubTitle>Nguồn giá</SubTitle>
          <p className="m-0 mt-1">{d.prices.sends}</p>
          <Muted className="mt-1">{d.prices.sources.length ? `Đang bật: ${d.prices.sources.join(', ')}.` : 'Chưa bật nguồn giá nào.'}</Muted>

          <SubTitle>Nhập dữ liệu</SubTitle>
          <p className="m-0 mt-1">{d.import.sends}</p>

          <SubTitle>Nhật ký trợ lý</SubTitle>
          <p className="m-0 mt-1">{d.turnLog.text}</p>
        </div>
      )}
    </Card>
  );
}
