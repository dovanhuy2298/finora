'use client';
import { useState, type ReactNode, type FormEvent } from 'react';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card as ShCard, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

// App-level building blocks on top of shadcn (components/ui/*). See DESIGN.md §5.

/** Caption text (12px, muted). */
export function Muted({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('text-xs text-muted-foreground', className)}>{children}</div>;
}

/** Section heading inside a card (13px muted semibold). */
export function SubTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('mt-3 text-[13px] font-medium text-muted-foreground', className)}>{children}</h3>;
}

export function Card({ title, children, right, className }: { title?: string; children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <ShCard className={cn('gap-3 py-4', className)}>
      {(title || right) && (
        <CardHeader className="flex items-center justify-between gap-3 px-4">
          <CardTitle className="text-[13px] font-medium text-muted-foreground">{title}</CardTitle>
          {right}
        </CardHeader>
      )}
      <CardContent className="px-4">{children}</CardContent>
    </ShCard>
  );
}

export function Kpi({ title, value, sub }: { title: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <ShCard className="h-full gap-1 py-4">
      <CardHeader className="px-4"><CardTitle className="text-[13px] font-medium text-muted-foreground">{title}</CardTitle></CardHeader>
      <CardContent className="px-4">
        <div className="whitespace-nowrap text-[26px] font-semibold">{value}</div>
        <Muted>{sub}</Muted>
      </CardContent>
    </ShCard>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <Label className="grid gap-1.5 text-xs font-normal text-muted-foreground [&_[data-slot=native-select-wrapper]]:w-full">{label}{children}</Label>;
}

export function Loading({ error, loading }: { error: string | null; loading: boolean }) {
  if (error) return <div className="text-sm text-destructive" role="alert">Không tải được dữ liệu: {error}</div>;
  return loading ? <Muted>Đang tải…</Muted> : null;
}

/** Form wrapper: runs `onSubmit`, shows the api error text, disables while saving. */
export function Form({ onSubmit, children, submit = 'Lưu', done }: { onSubmit: () => Promise<void>; children: ReactNode; submit?: string; done?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function go(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await onSubmit(); if (done) toast.success(done); } catch (x) { setErr(x instanceof ApiError || x instanceof Error ? x.message : 'Có lỗi xảy ra'); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={go} className="grid gap-3">
      <div className="grid items-end gap-3 [grid-template-columns:repeat(auto-fill,minmax(160px,1fr))]">{children}</div>
      <div className="flex items-center gap-3">
        <Button disabled={busy} type="submit">{busy ? 'Đang lưu…' : submit}</Button>
        {err && <span className="text-sm text-destructive" role="alert">{err}</span>}
      </div>
    </form>
  );
}

export function PageTitle({ title, sub }: { title: string; sub?: string }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold"><span className="text-primary">✻</span> {title}</h1>
      {sub && <Muted>{sub}</Muted>}
    </div>
  );
}

/** Delete flow of DESIGN.md §6: AlertDialog confirm, then toast. `onConfirm` throws on failure. */
export function ConfirmDelete({ what, onConfirm, label = 'Xóa' }: { what: string; onConfirm: () => Promise<void>; label?: string }) {
  async function go() {
    try { await onConfirm(); toast.success(`Đã xóa ${what}.`); } catch (e) { toast.error(`Không xóa được: ${(e as Error).message}`); }
  }
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild><Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" aria-label={`${label} ${what}`}>{label}</Button></AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Xóa {what}?</AlertDialogTitle>
          <AlertDialogDescription>Hành động này không thể hoàn tác.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Hủy</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={go}>Xóa</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
