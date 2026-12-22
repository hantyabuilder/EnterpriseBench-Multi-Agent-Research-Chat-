import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Eye, FileText, X } from 'lucide-react';
import {
  combinePythonScripts,
  compileResearchDraftMarkdown,
  extractCodeArtifacts,
  triggerTextDownload,
} from '../lib/draftExport.ts';
import { MarkdownRenderer } from './MarkdownRenderer.tsx';
import type { ChatMessage } from '../types/chat.ts';

interface DraftDrawerProps {
  open: boolean;
  onClose: () => void;
  messages: ChatMessage[];
}

export const DraftDrawer: React.FC<DraftDrawerProps> = ({ open, onClose, messages }) => {
  const [activeTab, setActiveTab] = useState<'markdown' | 'code'>('markdown');
  const [previewMode, setPreviewMode] = useState<'rendered' | 'raw'>('rendered');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const markdownDraft = useMemo(() => compileResearchDraftMarkdown(messages), [messages]);
  const codeArtifacts = useMemo(() => extractCodeArtifacts(messages), [messages]);
  const primaryPython = useMemo(() => combinePythonScripts(codeArtifacts), [codeArtifacts]);

  if (!open) return null;

  const pinnedCount = messages.filter((m) => m.role === 'assistant' && m.pinnedToDraft).length;

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="draft-drawer-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-3xl flex-col border-l border-white/[0.1] bg-[#0F141D] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] px-6 py-4">
          <div className="min-w-0">
            <h2 id="draft-drawer-title" className="font-display text-base font-semibold text-white truncate">
              Draf Kajian &amp; Skrip Evaluasi
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {pinnedCount > 0
                ? `Menampilkan ${pinnedCount} bagian yang disematkan ke draf.`
                : 'Otomatis dikompilasi dari seluruh kontribusi agen pada sesi ini.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
            aria-label="Tutup drawer draf"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Tabs & Quick actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#121721] px-6 py-3">
          <div className="flex items-center gap-1 rounded-lg bg-[#0B0E14] p-1">
            <button
              type="button"
              onClick={() => setActiveTab('markdown')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'markdown'
                  ? 'bg-white/[0.1] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Naskah Kajian (.md)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('code')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'code'
                  ? 'bg-white/[0.1] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span>Skrip &amp; Kode ({codeArtifacts.length})</span>
            </button>
          </div>

          {activeTab === 'markdown' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewMode((m) => (m === 'rendered' ? 'raw' : 'rendered'))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>{previewMode === 'rendered' ? 'Teks Mentah' : 'Pratinjau'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleCopy(markdownDraft, 'md')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedId === 'md' ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedId === 'md' ? 'Disalin' : 'Salin'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(
                    'enterprise_bench_research_draft.md',
                    markdownDraft,
                    'text/markdown;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh .md</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload('run_enterprise_eval.py', primaryPython, 'text/x-python;charset=utf-8')
                }
                disabled={!codeArtifacts.some((a) => a.language === 'python' || a.language === 'py')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh run_enterprise_eval.py</span>
              </button>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {activeTab === 'markdown' ? (
            previewMode === 'rendered' ? (
              <MarkdownRenderer content={markdownDraft} />
            ) : (
              <textarea
                readOnly
                value={markdownDraft}
                className="h-full min-h-[420px] w-full resize-none rounded-xl border border-white/[0.08] bg-[#0B0E14] p-4 font-mono text-[12.5px] leading-relaxed text-slate-200 focus:outline-none"
              />
            )
          ) : codeArtifacts.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-white/[0.1] bg-white/[0.015] p-6 text-center">
              <Code2 className="mb-3 h-7 w-7 text-slate-500" />
              <p className="text-sm font-medium text-slate-200">
                Belum ada skrip Python atau SQL pada percakapan ini
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-400">
                Minta @EvalScriptEngineer untuk membuat skrip pengujian otomatis (run_enterprise_eval.py) di jendela chatbox agar muncul di sini.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {codeArtifacts.map((artifact) => (
                <div
                  key={artifact.id}
                  className="overflow-hidden rounded-xl border border-white/[0.09] bg-[#0B0E14]"
                >
                  <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] bg-white/[0.025] px-4 py-2.5">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-medium text-white truncate">
                        {artifact.filename}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {artifact.language} · {artifact.sourceAgent} ·{' '}
                        {artifact.code.split('\n').length} baris
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(artifact.code, artifact.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] px-2.5 py-1 text-xs text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white cursor-pointer"
                      >
                        {copiedId === artifact.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedId === artifact.id ? 'Disalin' : 'Salin'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => triggerTextDownload(artifact.filename, artifact.code + '\n')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.09] px-2.5 py-1 text-xs text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Unduh</span>
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-96 overflow-auto p-4 font-mono text-[12.5px] leading-[1.6] text-slate-200">
                    <code>{artifact.code}</code>
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
