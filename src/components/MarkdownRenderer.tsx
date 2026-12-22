import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import { Check, Copy, Download } from 'lucide-react';
import { triggerTextDownload } from '../lib/draftExport.ts';

interface MarkdownRendererProps {
  content: string;
}

function extractTextFromChildren(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromChildren).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromChildren(node.props.children);
  }
  return '';
}

function getDownloadExtension(lang: string): string {
  const lower = lang.toLowerCase();
  if (lower === 'python' || lower === 'py') return 'py';
  if (lower === 'sql') return 'sql';
  if (lower === 'json' || lower === 'jsonl') return lower;
  if (lower === 'bash' || lower === 'sh' || lower === 'shell') return 'sh';
  if (lower === 'markdown' || lower === 'md') return 'md';
  if (lower === 'csv') return 'csv';
  if (lower === 'yaml' || lower === 'yml') return 'yaml';
  if (lower === 'typescript' || lower === 'ts') return 'ts';
  if (lower === 'javascript' || lower === 'js') return 'js';
  return 'txt';
}

interface CodeBlockProps {
  className?: string;
  children?: React.ReactNode;
}

const CodeBlock: React.FC<CodeBlockProps> = ({ className, children }) => {
  const [copied, setCopied] = useState(false);

  const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(className || '');
  const language = langMatch ? langMatch[1].toLowerCase() : 'text';
  const rawCode = useMemo(() => extractTextFromChildren(children).replace(/\n$/, ''), [children]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownload = () => {
    const ext = getDownloadExtension(language);
    const filename =
      ext === 'py' && /run_enterprise_eval|argparse|chat\/completions/.test(rawCode)
        ? 'run_enterprise_eval.py'
        : ext === 'sql'
        ? 'enterprise_query.sql'
        : `enterprise_bench.${ext}`;
    triggerTextDownload(filename, rawCode + '\n');
  };

  const canDownload = ['py', 'python', 'sql', 'json', 'jsonl', 'sh', 'bash', 'csv', 'yaml', 'yml', 'md'].includes(language);

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-white/[0.09] bg-[#0D1119]">
      <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.025] px-3.5 py-2 text-xs text-slate-400">
        <span className="font-mono font-medium tracking-wide text-slate-300">{language}</span>
        <div className="flex items-center gap-1.5">
          {canDownload && (
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              title={`Unduh sebagai .${getDownloadExtension(language)}`}
            >
              <Download className="h-3.5 w-3.5" />
              <span>.{getDownloadExtension(language)}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">Disalin</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Salin</span>
              </>
            )}
          </button>
        </div>
      </div>
      <div className="overflow-x-auto p-4 text-[13px] leading-[1.6]">
        <pre className="m-0 bg-transparent p-0">
          <code className={className}>{children}</code>
        </pre>
      </div>
    </div>
  );
};

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  return (
    <div className="max-w-none text-[15px] leading-[1.72] text-[#DCE1EC]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }], rehypeHighlight]}
        components={{
          h1: ({ children }) => (
            <h1 className="font-display mt-6 mb-3 text-2xl font-semibold tracking-tight text-white text-balance first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="font-display mt-6 mb-2.5 border-b border-white/[0.07] pb-1.5 text-lg font-semibold tracking-tight text-slate-100 first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="font-display mt-5 mb-2 text-[15.5px] font-semibold text-slate-100">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="font-display mt-4 mb-1.5 text-[14.5px] font-semibold text-slate-200">
              {children}
            </h4>
          ),
          p: ({ children }) => <p className="my-3 leading-[1.72] text-[#DCE1EC] first:mt-0 last:mb-0">{children}</p>,
          ul: ({ children }) => (
            <ul className="my-3 list-disc space-y-1.5 pl-5 text-[#DCE1EC] marker:text-slate-500">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3 list-decimal space-y-1.5 pl-5 text-[#DCE1EC] marker:text-slate-400 marker:font-mono marker:text-sm">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-1 leading-[1.68]">{children}</li>,
          strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
          em: ({ children }) => <em className="italic text-slate-300">{children}</em>,
          hr: () => <hr className="my-6 border-white/[0.08]" />,
          blockquote: ({ children }) => (
            <blockquote className="my-4 rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-[14.5px] text-slate-300">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-300 underline decoration-sky-400/40 underline-offset-4 transition-colors hover:text-sky-200 hover:decoration-sky-300"
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto rounded-xl border border-white/[0.09] bg-[#0F141E]">
              <table className="w-full border-collapse text-left text-[13.5px] tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-white/[0.09] bg-white/[0.03] text-slate-200">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-white/[0.06]">{children}</tbody>,
          tr: ({ children }) => <tr className="transition-colors hover:bg-white/[0.025]">{children}</tr>,
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 text-xs font-semibold tracking-wide text-slate-200 whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2.5 align-top leading-[1.55] text-slate-300">{children}</td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => {
            const isBlock = Boolean(className?.includes('language-') || String(children).includes('\n'));
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code className="rounded-md border border-white/[0.08] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[13px] text-sky-200">
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
