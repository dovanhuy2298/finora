'use client';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';

// Typography for rendered Markdown, expressed with tokens (DESIGN.md §2/§3): no custom CSS classes.
const STYLE = [
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0 [overflow-wrap:anywhere]',
  '[&_p]:mb-2 [&_ul]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_li>p]:m-0',
  '[&_strong]:font-semibold [&_h1]:mt-2.5 [&_h1]:mb-1 [&_h1]:font-semibold [&_h2]:mt-2.5 [&_h2]:mb-1 [&_h2]:font-semibold [&_h3]:mt-2.5 [&_h3]:mb-1 [&_h3]:font-semibold [&_h4]:mt-2.5 [&_h4]:mb-1 [&_h4]:font-semibold',
  '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-px [&_code]:text-[0.9em]',
  '[&_pre]:mb-2 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_a]:text-primary [&_blockquote]:mb-2 [&_blockquote]:border-l-[3px] [&_blockquote]:pl-2.5 [&_blockquote]:text-muted-foreground',
  '[&_table]:w-auto [&_table]:border-collapse [&_table]:text-xs [&_th]:border-b [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_td]:border-b [&_td]:px-2 [&_td]:py-1 [&_td]:text-left',
].join(' ');

/** Renders assistant/Digest text as Markdown. Raw HTML is dropped; links open in a new tab. */
export function Markdown({ children, className = '' }: { children: string; className?: string }) {
  return (
    <div className={cn(STYLE, className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ node: _n, ...p }) => <a {...p} target="_blank" rel="noreferrer noopener" />,
          table: ({ node: _n, ...p }) => <div className="mb-2 overflow-x-auto"><table {...p} /></div>,
        }}
      >
        {children.normalize('NFC')}
      </ReactMarkdown>
    </div>
  );
}
