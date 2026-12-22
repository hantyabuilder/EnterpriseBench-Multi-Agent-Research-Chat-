import React, { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, Server, Trash2, X, XCircle } from 'lucide-react';
import { testLocalEndpointDirect } from '../lib/localClient.ts';
import type { AppSettings, ProviderMode, ServerConfigStatus } from '../types/chat.ts';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: AppSettings;
  onChangeSettings: (next: AppSettings) => void;
  serverStatus: ServerConfigStatus;
  onClearChat: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  settings,
  onChangeSettings,
  serverStatus,
  onClearChat,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);

  if (!open) return null;

  const update = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setTestResult(null);
    onChangeSettings({ ...settings, [key]: value });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      if (settings.provider === 'local-openai' && settings.localUseBrowserDirect) {
        const result = await testLocalEndpointDirect(settings.localEndpoint);
        setTestResult({ ok: result.ok, message: result.message });
        if (result.models && result.models.length > 0) {
          setDiscoveredModels(result.models);
        }
        return;
      }

      const res = await fetch('/api/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: settings.provider,
          customGeminiKey: settings.customGeminiKey,
          geminiModel: settings.geminiModel,
          localEndpoint: settings.localEndpoint,
        }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        message: string;
        models?: string[];
      };
      setTestResult({ ok: Boolean(data.ok), message: data.message });
      if (Array.isArray(data.models) && data.models.length > 0) {
        setDiscoveredModels(data.models);
      }
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Gagal menguji koneksi.',
      });
    } finally {
      setTesting(false);
    }
  };

  const providers: Array<{ id: ProviderMode; title: string; desc: string }> = [
    {
      id: 'server-gemini',
      title: 'Gemini Server',
      desc: serverStatus.hasServerGeminiKey
        ? 'Aktif otomatis dari server tanpa perlu mengisi key.'
        : 'Server belum memiliki GEMINI_API_KEY.',
    },
    {
      id: 'custom-gemini',
      title: 'Gemini API Key Sendiri',
      desc: 'Gunakan API Key pribadi (disimpan hanya di browser Anda).',
    },
    {
      id: 'local-openai',
      title: 'Endpoint Lokal (llama.cpp / Ollama)',
      desc: 'Hubungkan ke server OpenAI-compatible seperti http://localhost:8080/v1.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#121721] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div>
            <h2 id="settings-modal-title" className="font-display text-base font-semibold text-white">
              Pengaturan Model &amp; Koneksi
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Pilih Gemini API atau sambungkan langsung ke llama-server / Ollama lokal.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
            aria-label="Tutup pengaturan"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Provider selection */}
          <section className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-300">Sumber Model AI</label>
            <div className="space-y-2">
              {providers.map((item) => {
                const active = settings.provider === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => update('provider', item.id)}
                    className={`w-full rounded-xl border px-4 py-3 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-sky-400/50 bg-sky-500/[0.09] text-white'
                        : 'border-white/[0.08] bg-white/[0.02] text-slate-300 hover:border-white/[0.15] hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="text-sm font-medium">{item.title}</div>
                    <div className="mt-0.5 text-xs text-slate-400">{item.desc}</div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Custom Gemini key section */}
          {settings.provider === 'custom-gemini' && (
            <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#0D1119] p-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Gemini API Key
                </label>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={settings.customGeminiKey}
                    onChange={(e) => update('customGeminiKey', e.target.value)}
                    placeholder="AIza..."
                    className="w-full rounded-lg border border-white/[0.1] bg-[#141A26] px-3.5 py-2.5 pr-10 font-mono text-xs text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((prev) => !prev)}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    aria-label={showKey ? 'Sembunyikan key' : 'Tampilkan key'}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  Key hanya disimpan di localStorage browser Anda dan tidak disimpan di server.
                </p>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Model Gemini
                </label>
                <select
                  value={settings.geminiModel}
                  onChange={(e) => update('geminiModel', e.target.value)}
                  className="w-full rounded-lg border border-white/[0.1] bg-[#141A26] px-3 py-2 text-xs text-white focus:border-sky-400/60 focus:outline-none"
                >
                  <option value="gemini-helium">gemini-helium (Cepat &amp; Default)</option>
                  <option value="gemini-3.5-flash-lite">gemini-3.5-flash-lite (Paling Ringan)</option>
                </select>
              </div>
            </section>
          )}

          {/* Local OpenAI-compatible section */}
          {settings.provider === 'local-openai' && (
            <section className="space-y-3.5 rounded-xl border border-white/[0.08] bg-[#0D1119] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-slate-200">
                  <Server className="h-3.5 w-3.5 text-emerald-400" />
                  Preset Endpoint
                </span>
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      update('localEndpoint', 'http://localhost:8080/v1');
                      if (!settings.localModel || settings.localModel === 'qwen2.5-coder:7b') {
                        update('localModel', 'local-model');
                      }
                    }}
                    className="rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-slate-300 transition-colors hover:bg-white/[0.09] hover:text-white cursor-pointer"
                  >
                    llama-server :8080
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      update('localEndpoint', 'http://localhost:11434/v1');
                      update('localModel', 'qwen2.5-coder:7b');
                    }}
                    className="rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-slate-300 transition-colors hover:bg-white/[0.09] hover:text-white cursor-pointer"
                  >
                    Ollama :11434
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Base URL OpenAI-Compatible
                </label>
                <input
                  type="text"
                  value={settings.localEndpoint}
                  onChange={(e) => update('localEndpoint', e.target.value)}
                  placeholder="http://localhost:8080/v1"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#141A26] px-3.5 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">
                  Nama Model Lokal
                </label>
                <input
                  type="text"
                  value={settings.localModel}
                  onChange={(e) => update('localModel', e.target.value)}
                  placeholder="qwen2.5-coder:7b / local-model"
                  className="w-full rounded-lg border border-white/[0.1] bg-[#141A26] px-3.5 py-2 font-mono text-xs text-white placeholder:text-slate-500 focus:border-sky-400/60 focus:outline-none"
                />
                {discoveredModels.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {discoveredModels.slice(0, 6).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => update('localModel', m)}
                        className="rounded-md border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-slate-300 hover:bg-white/[0.1] cursor-pointer"
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 pt-1 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={settings.localUseBrowserDirect}
                  onChange={(e) => update('localUseBrowserDirect', e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-sky-400"
                />
                <span>
                  <span className="font-medium text-slate-200">Koneksi langsung dari browser</span>
                  <span className="mt-0.5 block text-[11px] text-slate-400">
                    Aktifkan bila aplikasi ini diakses lewat cloud sementara llama-server/Ollama berjalan di komputer Anda (membutuhkan CORS aktif di server lokal).
                  </span>
                </span>
              </label>
            </section>
          )}

          {/* Test connection bar */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.05] px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.1] disabled:opacity-50 cursor-pointer"
            >
              {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Uji Koneksi</span>
            </button>
            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                  testResult.ok
                    ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-400/25 bg-rose-500/10 text-rose-200'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>

          {/* Academic defaults */}
          <section className="grid grid-cols-1 gap-4 border-t border-white/[0.07] pt-5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Bahasa Naskah Default
              </label>
              <select
                value={settings.language}
                onChange={(e) => update('language', e.target.value as 'id' | 'en')}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0D1119] px-3 py-2 text-xs text-white focus:border-sky-400/60 focus:outline-none"
              >
                <option value="id">Bahasa Indonesia Formal</option>
                <option value="en">Academic English (IEEE)</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Maks. Agen Auto-Collab / Pesan
              </label>
              <select
                value={settings.maxAutoAgents}
                onChange={(e) => update('maxAutoAgents', Number(e.target.value))}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0D1119] px-3 py-2 text-xs text-white focus:border-sky-400/60 focus:outline-none"
              >
                <option value={2}>2 Agen Spesialis</option>
                <option value={3}>3 Agen Spesialis (Disarankan)</option>
                <option value={4}>4 Agen (Seluruh Tim)</option>
              </select>
            </div>
          </section>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#0E131C] px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              onClearChat();
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/10 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Hapus Riwayat Chat</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 cursor-pointer"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
};
