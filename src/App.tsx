import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  FileSpreadsheet,
  FileText,
  Loader2,
  Paperclip,
  RotateCcw,
  Settings,
  Square,
  X,
} from 'lucide-react';
import { AGENTS, AGENT_ORDER, RESEARCH_TOPIC, STARTER_PROMPTS } from './lib/agents.ts';
import { runLocalDirectStream } from './lib/localClient.ts';
import { MarkdownRenderer } from './components/MarkdownRenderer.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { DraftDrawer } from './components/DraftDrawer.tsx';
import type {
  AgentId,
  AppSettings,
  AttachmentFile,
  ChatMessage,
  ServerConfigStatus,
  StreamEvent,
  TargetMode,
} from './types/chat.ts';

const STORAGE_MESSAGES_KEY = 'enterprisebench_messages_v1';
const STORAGE_SETTINGS_KEY = 'enterprisebench_settings_v1';
const MAX_ATTACHMENT_CHARS = 24000;

const DEFAULT_SETTINGS: AppSettings = {
  provider: 'server-gemini',
  customGeminiKey: '',
  geminiModel: 'gemini-helium',
  localEndpoint: 'http://localhost:8080/v1',
  localModel: 'local-model',
  localUseBrowserDirect: false,
  language: 'id',
  maxAutoAgents: 3,
};

function createId(prefix = 'msg'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function loadStoredSettings(): AppSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AppSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function loadStoredMessages(): ChatMessage[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatMessage[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((m) => ({ ...m, isStreaming: false }));
  } catch {
    return [];
  }
}

export default function App() {
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadStoredMessages());
  const [settings, setSettings] = useState<AppSettings>(() => loadStoredSettings());
  const [targetMode, setTargetMode] = useState<TargetMode>('auto-collab');
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);

  const [inputText, setInputText] = useState('');
  const [attachments, setAttachments] = useState<AttachmentFile[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [activePlanNote, setActivePlanNote] = useState<string>('');
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [serverStatus, setServerStatus] = useState<ServerConfigStatus>({
    hasServerGeminiKey: true,
    defaultModel: 'gemini-helium',
  });

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const userScrolledUpRef = useRef(false);

  // Fetch server config status on mount
  useEffect(() => {
    let active = true;
    fetch('/api/config-status')
      .then((res) => res.json())
      .then((data: ServerConfigStatus) => {
        if (!active) return;
        setServerStatus(data);
        // Auto-fallback hint only if no stored settings and server lacks key
        if (!data.hasServerGeminiKey && settings.provider === 'server-gemini') {
          setSettings((prev) => ({ ...prev, geminiModel: data.defaultModel || prev.geminiModel }));
        }
      })
      .catch(() => {
        // Ignore silent status check errors
      });
    return () => {
      active = false;
    };
  }, []);

  // Persist messages & settings
  useEffect(() => {
    try {
      const toPersist = messages.filter((m) => !m.isStreaming && m.role !== 'error');
      window.localStorage.setItem(STORAGE_MESSAGES_KEY, JSON.stringify(toPersist.slice(-60)));
    } catch {
      // Storage quota exceeded ignored
    }
  }, [messages]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Storage ignored
    }
  }, [settings]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setAgentMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [inputText]);

  const scrollToBottom = (behavior: ScrollBehavior = 'smooth') => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    userScrolledUpRef.current = false;
    setShowScrollDown(false);
  };

  useEffect(() => {
    if (!userScrolledUpRef.current) {
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, [messages, activePlanNote]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const scrolledUp = distanceFromBottom > 120;
    userScrolledUpRef.current = scrolledUp;
    setShowScrollDown(scrolledUp);
  };

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const loaded: AttachmentFile[] = [];
    for (const file of files.slice(0, 4)) {
      const text = await file.text().catch(() => '');
      const truncated = text.length > MAX_ATTACHMENT_CHARS;
      loaded.push({
        id: createId('att'),
        name: file.name,
        size: file.size,
        mimeType: file.type || 'text/plain',
        content: truncated ? text.slice(0, MAX_ATTACHMENT_CHARS) : text,
        truncated,
      });
    }
    setAttachments((prev) => [...prev, ...loaded].slice(0, 5));
    e.target.value = '';
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const applyStreamEvent = (
    event: StreamEvent,
    streamingIdMap: Map<AgentId, string>
  ) => {
    if (event.type === 'plan') {
      setActivePlanNote(event.reason);
      return;
    }

    if (event.type === 'agent_start') {
      const newMsgId = createId(`agent-${event.agentId}`);
      streamingIdMap.set(event.agentId, newMsgId);
      setActivePlanNote(
        event.total > 1
          ? `Giliran ${event.index + 1}/${event.total} · ${AGENTS[event.agentId].handle} sedang menulis...`
          : `${AGENTS[event.agentId].handle} sedang menyusun jawaban...`
      );
      setMessages((prev) => [
        ...prev,
        {
          id: newMsgId,
          role: 'assistant',
          agentId: event.agentId,
          content: '',
          timestamp: Date.now(),
          modelLabel: event.modelLabel,
          provider: settings.provider,
          isStreaming: true,
        },
      ]);
      return;
    }

    if (event.type === 'agent_delta') {
      const msgId = streamingIdMap.get(event.agentId);
      if (!msgId) return;
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, content: m.content + event.text } : m))
      );
      return;
    }

    if (event.type === 'agent_done') {
      const msgId = streamingIdMap.get(event.agentId);
      if (!msgId) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                isStreaming: false,
                durationMs: event.durationMs,
                modelLabel: event.modelLabel,
              }
            : m
        )
      );
      return;
    }

    if (event.type === 'error') {
      setMessages((prev) => [
        ...prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m)),
        {
          id: createId('err'),
          role: 'error',
          content: event.message,
          timestamp: Date.now(),
        },
      ]);
      return;
    }

    if (event.type === 'done') {
      setMessages((prev) => prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m)));
      setActivePlanNote('');
    }
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsGenerating(false);
    setActivePlanNote('');
    setMessages((prev) => prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m)));
  };

  const handleSend = async (overridePrompt?: string) => {
    const promptText = (overridePrompt ?? inputText).trim();
    if ((!promptText && attachments.length === 0) || isGenerating) return;

    const currentAttachments = overridePrompt ? [] : attachments;
    const userMessage: ChatMessage = {
      id: createId('user'),
      role: 'user',
      content: promptText || 'Analisis file log/data benchmark yang saya lampirkan.',
      timestamp: Date.now(),
      attachments: currentAttachments.length > 0 ? currentAttachments : undefined,
    };

    const nextHistory = [...messages.filter((m) => m.role !== 'error'), userMessage];
    setMessages((prev) => [...prev, userMessage]);
    if (!overridePrompt) setInputText('');
    setAttachments([]);
    setIsGenerating(true);
    setActivePlanNote('Menentukan tim agen spesialis...');
    userScrolledUpRef.current = false;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const streamingIdMap = new Map<AgentId, string>();

    try {
      if (settings.provider === 'local-openai' && settings.localUseBrowserDirect) {
        await runLocalDirectStream({
          messages: nextHistory,
          targetMode,
          settings,
          signal: controller.signal,
          onEvent: (evt) => applyStreamEvent(evt, streamingIdMap),
        });
      } else {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: nextHistory.map((m) => ({
              role: m.role,
              agentId: m.agentId,
              content: m.content,
              attachments: m.attachments,
            })),
            targetMode,
            language: settings.language,
            provider: settings.provider,
            customGeminiKey: settings.customGeminiKey,
            geminiModel: settings.geminiModel,
            localEndpoint: settings.localEndpoint,
            localModel: settings.localModel,
            maxAutoAgents: settings.maxAutoAgents,
          }),
          signal: controller.signal,
        });

        if (!res.ok || !res.body) {
          const errPayload = await res.json().catch(() => ({ error: res.statusText }));
          throw new Error(errPayload?.error || `HTTP ${res.status}`);
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            const line = frame
              .split('\n')
              .find((l) => l.startsWith('data:'));
            if (!line) continue;
            try {
              const event = JSON.parse(line.slice(5).trim()) as StreamEvent;
              applyStreamEvent(event, streamingIdMap);
            } catch {
              // Ignore partial frames
            }
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Gagal menerima respons dari server.';
        applyStreamEvent({ type: 'error', message: msg }, streamingIdMap);
      }
    } finally {
      setIsGenerating(false);
      setActivePlanNote('');
      abortControllerRef.current = null;
      setMessages((prev) => prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m)));
    }
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedMessageId(msg.id);
      window.setTimeout(() => setCopiedMessageId(null), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  const handleTogglePin = (msgId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, pinnedToDraft: !m.pinnedToDraft } : m))
    );
  };

  const handleClearChat = () => {
    handleStop();
    setMessages([]);
    window.localStorage.removeItem(STORAGE_MESSAGES_KEY);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const activeTargetLabel = useMemo(() => {
    if (targetMode === 'auto-collab') return 'Semua Tim Agen (Auto-Collab)';
    return AGENTS[targetMode].handle;
  }, [targetMode]);

  const activeProviderLabel = useMemo(() => {
    if (settings.provider === 'local-openai') {
      return `Lokal · ${settings.localModel || 'local-model'} (${settings.localEndpoint})`;
    }
    if (settings.provider === 'custom-gemini') {
      return `Gemini Key Pribadi · ${settings.geminiModel}`;
    }
    return `Gemini Server · ${serverStatus.defaultModel || settings.geminiModel}`;
  }, [settings, serverStatus.defaultModel]);

  const pinnedDraftCount = useMemo(
    () => messages.filter((m) => m.role === 'assistant' && m.pinnedToDraft).length,
    [messages]
  );

  const hasConversation = messages.length > 0;

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#0B0E14] text-[#E6E9EF]">
      {/* Minimal single-row full-width chat header */}
      <header className="z-30 flex h-[60px] shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0B0E14]/95 px-4 backdrop-blur-md md:px-6">
        {/* Left: Brand wordmark + Agent dropdown */}
        <div className="flex min-w-0 items-center gap-3 md:gap-4">
          <span className="font-display text-[15.5px] font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
            EnterpriseBench
          </span>

          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setAgentMenuOpen((o) => !o)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.1] bg-[#121721] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-white/[0.2] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              aria-haspopup="listbox"
              aria-expanded={agentMenuOpen}
            >
              {targetMode !== 'auto-collab' && (
                <span className={`h-2 w-2 rounded-full ${AGENTS[targetMode].colorDot}`} />
              )}
              <span className="max-w-[165px] truncate sm:max-w-none">{activeTargetLabel}</span>
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>

            {agentMenuOpen && (
              <div
                className="absolute top-[calc(100%+6px)] left-0 z-40 w-[300px] overflow-hidden rounded-xl border border-white/[0.12] bg-[#121721] p-1.5 shadow-2xl"
                role="listbox"
              >
                <button
                  type="button"
                  onClick={() => {
                    setTargetMode('auto-collab');
                    setAgentMenuOpen(false);
                  }}
                  className={`flex w-full items-start justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    targetMode === 'auto-collab'
                      ? 'bg-sky-500/12 text-white'
                      : 'text-slate-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <div>
                    <div className="text-xs font-semibold">Semua Tim Agen (Auto-Collab)</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-slate-400">
                      Memilih &amp; mengurutkan agen spesialis otomatis sesuai pertanyaan Anda.
                    </div>
                  </div>
                  {targetMode === 'auto-collab' && (
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
                  )}
                </button>

                <div className="my-1.5 border-t border-white/[0.07]" />

                {AGENT_ORDER.map((id) => {
                  const agent = AGENTS[id];
                  const active = targetMode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setTargetMode(id);
                        setAgentMenuOpen(false);
                      }}
                      className={`flex w-full items-start justify-between gap-2.5 rounded-lg px-3 py-2 text-left transition-colors cursor-pointer ${
                        active ? 'bg-white/[0.08] text-white' : 'text-slate-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <span
                          className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border font-mono text-[10px] font-semibold ${agent.colorBg} ${agent.colorText} ${agent.colorBorder}`}
                        >
                          {agent.shortCode}
                        </span>
                        <div>
                          <div className="text-xs font-semibold">{agent.handle}</div>
                          <div className="mt-0.5 text-[11px] leading-snug text-slate-400">
                            {agent.roleLabel}
                          </div>
                        </div>
                      </div>
                      {active && <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-sky-400" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Draft Drawer button + Settings gear */}
        <div className="flex shrink-0 items-center gap-2">
          {hasConversation && (
            <button
              type="button"
              onClick={handleClearChat}
              className="hidden h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-200 whitespace-nowrap shrink-0 sm:inline-flex cursor-pointer"
              title="Mulai sesi baru"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Baru</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setDraftOpen(true)}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-white/[0.11] bg-white/[0.04] px-3 text-xs font-medium text-slate-100 transition-colors hover:border-white/[0.2] hover:bg-white/[0.08] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-sky-300" />
            <span className="hidden md:inline">Lihat &amp; Unduh Draf Kajian (.md / .py)</span>
            <span className="md:hidden">Draf Kajian</span>
            {pinnedDraftCount > 0 && (
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                ({pinnedDraftCount})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.03] text-slate-300 transition-colors hover:border-white/[0.2] hover:bg-white/[0.08] hover:text-white shrink-0 cursor-pointer"
            aria-label="Pengaturan API Key & Localhost"
            title="Pengaturan API Key / Localhost"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main full-screen centered conversation viewport */}
      <main
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative flex-1 overflow-y-auto scroll-smooth"
      >
        <div className="mx-auto w-full max-w-4xl px-4 py-8 md:px-6 md:py-10">
          {/* Welcome message & 4 Starter Prompts */}
          {!hasConversation && (
            <div className="mx-auto max-w-3xl space-y-8 pt-4 md:pt-8">
              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-400">
                  Tim Riset Multi-Agen · Benchmarking LLM Lokal · 100% Offline Enterprise
                </p>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-white text-balance sm:text-[30px] sm:leading-[1.22]">
                  {RESEARCH_TOPIC}
                </h1>
                <p className="max-w-2xl text-[15px] leading-[1.68] text-slate-300">
                  Selamat datang. Empat agen spesialis siap berkolaborasi langsung di jendela ini untuk memetakan batasan perangkat keras, merancang metrik benchmark empiris, menulis skrip uji Python otomatis, hingga menyusun naskah ilmiah berformat IEEE/IMRAD.
                </p>
              </div>

              {/* Clean 2x2 agent team intro (no nested shadows, single hairline divider style) */}
              <div className="grid grid-cols-1 gap-x-8 gap-y-5 border-y border-white/[0.08] py-6 sm:grid-cols-2">
                {AGENT_ORDER.map((id) => {
                  const agent = AGENTS[id];
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTargetMode(id)}
                      className="group flex items-start gap-3 text-left transition-opacity hover:opacity-100 cursor-pointer"
                    >
                      <span
                        className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono text-[11px] font-semibold ${agent.colorBg} ${agent.colorText} ${agent.colorBorder}`}
                      >
                        {agent.shortCode}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`text-sm font-semibold ${agent.colorText} group-hover:underline underline-offset-4`}>
                            {agent.handle}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs font-medium text-slate-200">
                          {agent.roleLabel}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-400">
                          {agent.summary}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* 4 Starter Prompts */}
              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-400">
                  Pertanyaan pemantik untuk memulai sesi riset
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleSend(item.prompt)}
                      className="group flex h-full flex-col justify-between rounded-xl border border-white/[0.09] bg-[#121721]/80 p-4 text-left transition-colors hover:border-sky-400/35 hover:bg-[#151C28] cursor-pointer"
                    >
                      <span className="text-[14px] leading-[1.52] font-medium text-slate-100 group-hover:text-white">
                        {item.label}
                      </span>
                      <span className="mt-3 text-[11.5px] text-slate-400">
                        {item.recommendedAgents}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Conversation messages */}
          {hasConversation && (
            <div className="space-y-8 pb-6">
              {messages.map((msg) => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] space-y-2.5 rounded-2xl border border-white/[0.09] bg-[#171E2C] px-4.5 py-3.5 text-[15px] leading-[1.65] text-slate-100 sm:max-w-[78%]">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2 pb-1">
                            {msg.attachments.map((att) => (
                              <span
                                key={att.id}
                                className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#0E131D] px-2.5 py-1 font-mono text-[11.5px] text-slate-300"
                              >
                                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-300" />
                                <span className="max-w-[180px] truncate">{att.name}</span>
                                <span className="text-slate-500">· {formatBytes(att.size)}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                      </div>
                    </div>
                  );
                }

                if (msg.role === 'error') {
                  return (
                    <div
                      key={msg.id}
                      className="rounded-xl border border-rose-400/25 bg-rose-500/[0.08] px-4.5 py-3.5 text-sm text-rose-100"
                    >
                      <div className="font-medium text-rose-200">Koneksi atau Permintaan Gagal</div>
                      <p className="mt-1 leading-relaxed text-rose-100/90">{msg.content}</p>
                      <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-rose-300/25 bg-rose-500/15 px-3 py-1.5 text-xs font-medium text-rose-100 transition-colors hover:bg-rose-500/25 cursor-pointer"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        <span>Buka Pengaturan Koneksi</span>
                      </button>
                    </div>
                  );
                }

                const agent = msg.agentId ? AGENTS[msg.agentId] : AGENTS.EnterpriseArch;

                return (
                  <article key={msg.id} className="space-y-3 border-b border-white/[0.06] pb-7 last:border-b-0">
                    {/* Agent identity header row */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono text-[11px] font-semibold ${agent.colorBg} ${agent.colorText} ${agent.colorBorder}`}
                        >
                          {agent.shortCode}
                        </span>
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className={`font-display text-sm font-semibold ${agent.colorText}`}>
                            {agent.handle}
                          </span>
                          <span className="text-xs text-slate-400">
                            · {agent.roleLabel}
                          </span>
                        </div>
                      </div>

                      {!msg.isStreaming && msg.durationMs !== undefined && (
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {msg.modelLabel || 'model'} · {(msg.durationMs / 1000).toFixed(1)}s
                        </span>
                      )}
                    </div>

                    {/* Response body */}
                    <div className="pl-0 sm:pl-9">
                      {msg.content ? (
                        <MarkdownRenderer content={msg.content} />
                      ) : (
                        <div className="flex items-center gap-2 py-2 text-sm text-slate-400">
                          <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                          <span>Sedang merumuskan respons {agent.handle}...</span>
                        </div>
                      )}

                      {/* Subtle action row when message is complete */}
                      {!msg.isStreaming && msg.content && (
                        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors hover:bg-white/[0.06] hover:text-slate-200 cursor-pointer"
                          >
                            {copiedMessageId === msg.id ? (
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

                          <button
                            type="button"
                            onClick={() => handleTogglePin(msg.id)}
                            className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors cursor-pointer ${
                              msg.pinnedToDraft
                                ? 'bg-sky-500/12 text-sky-300'
                                : 'hover:bg-white/[0.06] hover:text-slate-200'
                            }`}
                          >
                            <Bookmark className="h-3.5 w-3.5" />
                            <span>
                              {msg.pinnedToDraft ? 'Disematkan di Draf' : 'Sematkan ke Draf'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}

              {/* Live progress indicator between multi-agent turns */}
              {isGenerating && activePlanNote && (
                <div className="flex items-center gap-2.5 pl-0 text-xs text-slate-400 sm:pl-9">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                  <span>{activePlanNote}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Floating scroll-to-bottom button */}
        {showScrollDown && (
          <div className="sticky bottom-3 flex justify-center pointer-events-none">
            <button
              type="button"
              onClick={() => scrollToBottom('smooth')}
              className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.15] bg-[#161C27]/95 px-3 text-xs text-slate-200 shadow-lg backdrop-blur transition-colors hover:bg-[#1E2635] cursor-pointer"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              <span>Ke pesan terbaru</span>
            </button>
          </div>
        )}
      </main>

      {/* Bottom full-width centered composer */}
      <footer className="shrink-0 bg-gradient-to-t from-[#0B0E14] via-[#0B0E14] to-transparent px-4 pt-2 pb-4 md:px-6">
        <div className="mx-auto w-full max-w-4xl">
          <div className="rounded-2xl border border-white/[0.12] bg-[#121721] p-2.5 transition-colors focus-within:border-sky-400/45">
            {/* Attachment preview chips */}
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 px-1.5 pt-1 pb-2">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#0B0E14] px-2.5 py-1.5 text-xs text-slate-200"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 text-sky-300 shrink-0" />
                    <span className="max-w-[180px] truncate font-mono">{att.name}</span>
                    <span className="text-[11px] text-slate-500">
                      {formatBytes(att.size)}
                      {att.truncated ? ' (dipotong)' : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      className="rounded p-0.5 text-slate-400 transition-colors hover:bg-white/[0.1] hover:text-white cursor-pointer"
                      aria-label={`Hapus lampiran ${att.name}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              ref={textareaRef}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={2}
              placeholder={
                targetMode === 'auto-collab'
                  ? 'Tanyakan metodologi benchmark, skrip Python evaluasi, trade-off kuantisasi, atau draf makalah IEEE...'
                  : `Kirim pesan langsung ke ${AGENTS[targetMode].handle} (${AGENTS[targetMode].roleLabel})...`
              }
              className="w-full resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />

            <div className="mt-1 flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.csv,.md,.json,.log"
                  multiple
                  onChange={handleFileSelect}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs text-slate-300 transition-colors hover:bg-white/[0.08] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                  title="Lampirkan log atau CSV hasil benchmark nyata (.txt, .csv, .md)"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Lampirkan Log / CSV</span>
                </button>

                {/* Quick academic output language toggle */}
                <div className="flex items-center rounded-lg border border-white/[0.09] bg-[#0B0E14] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, language: 'id' }))}
                    className={`rounded-md px-2 py-1 font-medium transition-colors cursor-pointer ${
                      settings.language === 'id'
                        ? 'bg-white/[0.12] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    ID
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, language: 'en' }))}
                    className={`rounded-md px-2 py-1 font-medium transition-colors cursor-pointer ${
                      settings.language === 'en'
                        ? 'bg-white/[0.12] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    EN
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isGenerating ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/[0.12] px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.2] cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Hentikan</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    disabled={!inputText.trim() && attachments.length === 0}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500 text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:bg-white/[0.08] disabled:text-slate-500 cursor-pointer"
                    aria-label="Kirim pesan"
                  >
                    <ArrowUp className="h-4.5 w-4.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Quiet single-line context caption */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-500">
            <span className="truncate">{activeProviderLabel}</span>
            <span className="hidden sm:inline">Enter untuk kirim · Shift+Enter baris baru</span>
          </div>
        </div>
      </footer>

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onChangeSettings={setSettings}
        serverStatus={serverStatus}
        onClearChat={handleClearChat}
      />

      <DraftDrawer
        open={draftOpen}
        onClose={() => setDraftOpen(false)}
        messages={messages}
      />
    </div>
  );
}
