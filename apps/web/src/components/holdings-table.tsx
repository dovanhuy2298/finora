import type { Position } from '@/lib/types';
import { dmy, pct, qty, short, vnd } from '@/lib/format';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Muted } from '@/components/ui';
import { cn } from '@/lib/utils';

const CLASS: Record<string, string> = { STOCK: 'Cổ phiếu', GOLD: 'Vàng', FOREIGN_CURRENCY: 'Ngoại tệ', SAVINGS: 'Tiết kiệm' };
export const classLabel = (c: string) => CLASS[c] ?? c;

export function PriceTag({ p }: { p: Position }) {
  if (p.priceStatus === 'notApplicable') return <span className="text-xs text-muted-foreground">gốc + lãi ước tính</span>;
  if (p.priceStatus === 'none') return <Badge variant="outline" className="border-warn text-warn">chưa có giá</Badge>;
  return (
    <span className="text-xs text-muted-foreground">
      {p.priceLabel ?? p.priceSource ?? 'nguồn không rõ'}{p.priceAsOf ? `, ${dmy(p.priceAsOf)} ${new Date(p.priceAsOf).toTimeString().slice(0, 5)}` : ''}{' '}
      {p.priceStatus === 'stale' && <Badge variant="outline" className="border-warn text-warn">giá cũ</Badge>}
      {p.priceManual && <Badge variant="outline">nhập tay</Badge>}
    </span>
  );
}

export function HoldingsTable({ positions }: { positions: Position[] }) {
  if (positions.length === 0) return <Muted>Chưa có tài sản nắm giữ nào. Ghi một lần mua ở trang danh mục đầu tư.</Muted>;
  return (
    <Table aria-label="Tài sản nắm giữ">
      <TableHeader>
        <TableRow>
          <TableHead>Tài sản</TableHead>
          <TableHead className="text-right">Giá vốn</TableHead>
          <TableHead className="text-right">Giá trị</TableHead>
          <TableHead className="text-right">Lãi/lỗ</TableHead>
          <TableHead>Giá lấy từ</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {positions.map((p) => {
          const rel = p.unrealizedPnl !== null && p.cost ? (p.unrealizedPnl / p.cost) * 100 : null;
          return (
            <TableRow key={`${p.assetClass}|${p.asset}`}>
              <TableCell>{p.asset} <span className="text-xs text-muted-foreground">{qty(p.quantity)} · {classLabel(p.assetClass)}</span></TableCell>
              <TableCell className="text-right" title={vnd(p.cost)}>{short(p.cost)}</TableCell>
              <TableCell className="text-right" title={p.marketValue === null ? undefined : vnd(p.marketValue)}>{p.marketValue === null ? '—' : short(p.marketValue)}</TableCell>
              <TableCell className={cn('text-right', p.unrealizedPnl !== null && (p.unrealizedPnl >= 0 ? 'text-pos' : 'text-neg'))}>{rel === null ? '—' : pct(rel)}</TableCell>
              <TableCell><PriceTag p={p} /></TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
