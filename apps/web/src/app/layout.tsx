import './globals.css';
import type { ReactNode } from 'react';
import { Inter } from 'next/font/google';
import { Shell } from '@/components/shell';
import { Toaster } from '@/components/ui/sonner';

// The one and only app font (see DESIGN.md). Changing it needs a CR.
const sans = Inter({ variable: '--font-inter', subsets: ['latin', 'vietnamese'], display: 'swap' });

export const metadata = { title: 'Finora' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi" className={sans.variable}>
      <body><Shell>{children}</Shell><Toaster /></body>
    </html>
  );
}
