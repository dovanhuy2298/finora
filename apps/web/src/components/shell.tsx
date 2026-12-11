'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { ChatPanel } from '@/components/chat-panel';
import { OPEN_MESSAGE_EVENT } from '@/components/investment-profile';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const NAV = [
  { href: '/', label: 'Tổng quan' },
  { href: '/so-thu-chi', label: 'Sổ thu chi' },
  { href: '/portfolio', label: 'Danh mục đầu tư' },
  { href: '/import', label: 'Nhập dữ liệu' },
  { href: '/cai-dat', label: 'Cài đặt' },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [navOpen, setNavOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  useEffect(() => { setNavOpen(false); }, [path]);
  useEffect(() => {
    const onOpen = () => { setChatOpen(true); setNavOpen(false); }; // a suggestion's "Xem tin nhắn gốc" must show the chat even as a drawer
    window.addEventListener(OPEN_MESSAGE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_MESSAGE_EVENT, onOpen);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setNavOpen(false); setChatOpen(false); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="flex min-h-screen max-[1200px]:flex-wrap">
      <header className="sticky top-0 z-20 hidden w-full items-center justify-between gap-2 border-b bg-background px-3 py-2 max-[1200px]:flex">
        <Button variant="ghost" size="sm" className="min-[801px]:hidden" aria-expanded={navOpen} aria-controls="side-nav" onClick={() => { setNavOpen((v) => !v); setChatOpen(false); }}>☰ Menu</Button>
        <span className="text-lg font-semibold text-primary">Finora</span>
        <Button variant="ghost" size="sm" aria-expanded={chatOpen} onClick={() => { setChatOpen((v) => !v); setNavOpen(false); }}>Trợ lý</Button>
      </header>
      {(navOpen || chatOpen) && <div className="fixed inset-0 z-30 bg-black/40 min-[1201px]:hidden" onClick={() => { setNavOpen(false); setChatOpen(false); }} />}
      <nav
        id="side-nav"
        aria-label="Điều hướng"
        className={cn(
          'sticky top-0 flex h-screen w-[230px] flex-none flex-col gap-0.5 overflow-auto bg-muted px-2.5 py-3.5',
          navOpen ? 'max-[800px]:fixed max-[800px]:top-0 max-[800px]:left-0 max-[800px]:z-40 max-[800px]:shadow-xl' : 'max-[800px]:hidden',
        )}
      >
        <div className="px-2.5 pt-1 pb-3 text-[22px] font-semibold text-primary">Finora</div>
        {NAV.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            className={cn('rounded-lg px-2.5 py-[7px] no-underline hover:bg-foreground/[0.07]', path === n.href && 'bg-foreground/[0.07]')}
          >
            {n.label}
          </Link>
        ))}
      </nav>
      <main className="grid min-w-0 flex-1 content-start gap-3 px-8 py-7 max-[800px]:p-4">{children}</main>
      <ChatPanel open={chatOpen} onClose={() => setChatOpen(false)} />
    </div>
  );
}
