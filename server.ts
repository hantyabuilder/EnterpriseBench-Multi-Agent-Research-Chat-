import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  AGENTS,
  buildAgentSystemInstruction,
  selectCollabAgents,
} from './src/lib/agents.ts';
import type {
  AcademicLanguage,
  AgentId,
  AttachmentFile,
  ProviderMode,
  StreamEvent,
  TargetMode,
} from './src/types/chat.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_GEMINI_MODEL = 'gemini-helium';

const ALLOWED_AGENT_IDS = new Set<AgentId>([
  'EnterpriseArch',
  'BenchmarkDesigner',
  'EvalScriptEngineer',
  'ResearchWriter',
]);

interface IncomingHistoryMessage {
  role: 'user' | 'assistant';
  agentId?: AgentId;
  content: string;
  attachments?: AttachmentFile[];
}

interface ChatRequestBody {
  messages: IncomingHistoryMessage[];
  targetMode: TargetMode;
  language?: AcademicLanguage;
  provider?: ProviderMode;
  customGeminiKey?: string;
  geminiModel?: string;
  localEndpoint?: string;
  localModel?: string;
  maxAutoAgents?: number;
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:8080/v1';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function formatAttachmentsContext(attachments?: AttachmentFile[]): string {
  if (!attachments || attachments.length === 0) return '';
  const blocks = attachments.map((att) => {
    const note = att.truncated ? ' (konten dipotong untuk batas konteks)' : '';
    return `\n\n--- LAMPIRAN DATA: ${att.name}${note} ---\n\`\`\`\n${att.content}\n\`\`\`\n--- AKHIR LAMPIRAN: ${att.name} ---`;
  });
  return blocks.join('');
}

function buildConversationTranscript(
  messages: IncomingHistoryMessage[],
  priorAgentDrafts: Array<{ agentId: AgentId; content: string }>
): string {
  const recent = messages.slice(-14);
  const lines: string[] = [];

  for (const msg of recent) {
    if (msg.role === 'user') {
      const attBlock = formatAttachmentsContext(msg.attachments);
      lines.push(`[PENGGUNA]: ${msg.content}${attBlock}`);
    } else if (msg.role === 'assistant') {
      const speaker = msg.agentId ? `@${msg.agentId}` : 'Tim Agen';
      // Keep historical messages reasonably compact so multi-turn context stays sharp
      const body =
        msg.content.length > 6000
          ? `${msg.content.slice(0, 6000)}\n...[ringkasan dipotong]...`
          : msg.content;
      lines.push(`[${speaker}]:\n${body}`);
    }
  }

  for (const draft of priorAgentDrafts) {
    lines.push(`[OUTPUT @${draft.agentId} PADA GILIRAN INI]:\n${draft.content}`);
  }

  return lines.join('\n\n====================\n\n');
}

function sendSse(res: Response, event: StreamEvent): void {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

async function streamGeminiTurn(params: {
  ai: GoogleGenAI;
  model: string;
  systemInstruction: string;
  promptInput: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<string> {
  const { ai, model, systemInstruction, promptInput, signal, onDelta } = params;
  const stream = await ai.interactions.create({
    model,
    input: promptInput,
    system_instruction: systemInstruction,
    stream: true,
    store: false,
  });

  let fullText = '';
  for await (const event of stream) {
    if (signal.aborted) break;
    if (
      event.event_type === 'step.delta' &&
      event.delta &&
      event.delta.type === 'text' &&
      event.delta.text
    ) {
      fullText += event.delta.text;
      onDelta(event.delta.text);
    }
  }
  return fullText;
}

async function streamLocalOpenAiTurn(params: {
  baseUrl: string;
  model: string;
  systemInstruction: string;
  promptInput: string;
  signal: AbortSignal;
  onDelta: (text: string) => void;
}): Promise<string> {
  const { baseUrl, model, systemInstruction, promptInput, signal, onDelta } = params;
  const url = `${normalizeBaseUrl(baseUrl)}/chat/completions`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model || 'local-model',
      stream: true,
      temperature: 0.25,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: promptInput },
      ],
    }),
    signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Endpoint lokal (${url}) mengembalikan status ${response.status}: ${errText || response.statusText}`
    );
  }

  if (!response.body) {
    throw new Error(`Endpoint lokal (${url}) tidak mengembalikan stream body.`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      break;
    }
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      if (dataStr === '[DONE]') continue;
      try {
        const parsed = JSON.parse(dataStr);
        const deltaText =
          parsed?.choices?.[0]?.delta?.content ??
          parsed?.choices?.[0]?.message?.content ??
          '';
        if (deltaText) {
          fullText += deltaText;
          onDelta(deltaText);
        }
      } catch {
        // Ignore partial non-JSON SSE keepalives
      }
    }
  }

  return fullText;
}

function formatReadableError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|400.*key/i.test(raw)) {
    return 'API Key Gemini tidak valid. Periksa kembali API Key Anda di menu Pengaturan atau panel Settings > Secrets.';
  }
  if (/PERMISSION_DENIED|403/i.test(raw)) {
    return 'Akses ke Gemini API ditolak (403). Periksa izin API Key Anda.';
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return 'Kuota API Gemini tercapai (429). Tunggu sebentar atau gunakan model/API Key lain di Pengaturan.';
  }
  if (/ECONNREFUSED|fetch failed|ENOTFOUND/i.test(raw)) {
    return `Tidak dapat terhubung ke endpoint lokal dari server. Jika menjalankan llama-server / Ollama di komputer Anda sendiri, aktifkan opsi "Koneksi Langsung dari Browser" di Pengaturan.`;
  }
  return raw || 'Terjadi kesalahan saat menghubungi model AI.';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/config-status', (_req: Request, res: Response) => {
    res.json({
      hasServerGeminiKey: Boolean(process.env.GEMINI_API_KEY?.trim()),
      defaultModel: DEFAULT_GEMINI_MODEL,
    });
  });

  app.post('/api/test-connection', async (req: Request, res: Response) => {
    const {
      provider = 'server-gemini',
      customGeminiKey = '',
      geminiModel = DEFAULT_GEMINI_MODEL,
      localEndpoint = 'http://localhost:8080/v1',
    } = req.body as Partial<ChatRequestBody>;

    try {
      if (provider === 'local-openai') {
        const base = normalizeBaseUrl(localEndpoint);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const r = await fetch(`${base}/models`, { signal: controller.signal });
          clearTimeout(timer);
          if (!r.ok) {
            res.status(400).json({
              ok: false,
              message: `Endpoint lokal merespons status HTTP ${r.status}.`,
            });
            return;
          }
          const data = (await r.json().catch(() => ({}))) as {
            data?: Array<{ id?: string }>;
          };
          const models = Array.isArray(data?.data)
            ? data.data.map((m) => m.id).filter(Boolean)
            : [];
          res.json({
            ok: true,
            message:
              models.length > 0
                ? `Terhubung ke ${base}. Model tersedia: ${models.slice(0, 4).join(', ')}`
                : `Terhubung ke ${base}.`,
            models,
          });
          return;
        } finally {
          clearTimeout(timer);
        }
      }

      const activeKey =
        provider === 'custom-gemini'
          ? customGeminiKey.trim()
          : process.env.GEMINI_API_KEY?.trim() || '';

      if (!activeKey) {
        res.status(400).json({
          ok: false,
          message:
            provider === 'custom-gemini'
              ? 'Masukkan Gemini API Key terlebih dahulu.'
              : 'GEMINI_API_KEY belum tersedia di server. Gunakan mode Custom Key atau endpoint lokal.',
        });
        return;
      }

      const ai = createGeminiClient(activeKey);
      const interaction = await ai.interactions.create({
        model: geminiModel || DEFAULT_GEMINI_MODEL,
        input: 'Balas dengan satu kata: OK',
        store: false,
      });

      res.json({
        ok: true,
        message: `Terhubung ke Gemini (${geminiModel || DEFAULT_GEMINI_MODEL}). Respons: ${(interaction.output_text || 'OK').trim().slice(0, 40)}`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        message: formatReadableError(err),
      });
    }
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const body = req.body as ChatRequestBody;
    const {
      messages = [],
      targetMode = 'auto-collab',
      language = 'id',
      provider = 'server-gemini',
      customGeminiKey = '',
      geminiModel = DEFAULT_GEMINI_MODEL,
      localEndpoint = 'http://localhost:8080/v1',
      localModel = 'local-model',
      maxAutoAgents = 3,
    } = body;

    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Riwayat pesan tidak boleh kosong.' });
      return;
    }

    const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');
    if (!lastUserMessage) {
      res.status(400).json({ error: 'Tidak ditemukan pesan pengguna.' });
      return;
    }

    // Set up SSE headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      // Determine agent execution plan
      let plannedAgents: AgentId[];
      let planReason: string;
      if (targetMode === 'auto-collab') {
        const plan = selectCollabAgents(lastUserMessage.content, maxAutoAgents);
        plannedAgents = plan.agents;
        planReason = plan.reason;
      } else if (ALLOWED_AGENT_IDS.has(targetMode)) {
        plannedAgents = [targetMode];
        planReason = `Panggilan langsung ke ${AGENTS[targetMode].handle}`;
      } else {
        plannedAgents = ['EnterpriseArch'];
        planReason = 'Fallback ke @EnterpriseArch';
      }

      sendSse(res, { type: 'plan', agents: plannedAgents, reason: planReason });

      const activeKey =
        provider === 'custom-gemini'
          ? customGeminiKey.trim()
          : process.env.GEMINI_API_KEY?.trim() || '';

      if (provider !== 'local-openai' && !activeKey) {
        sendSse(res, {
          type: 'error',
          message:
            provider === 'custom-gemini'
              ? 'Custom Gemini API Key kosong. Masukkan key di menu Pengaturan.'
              : 'GEMINI_API_KEY server belum terkonfigurasi. Silakan masukkan API Key sendiri atau hubungkan endpoint lokal di ikon Pengaturan.',
        });
        sendSse(res, { type: 'done' });
        res.end();
        return;
      }

      const ai = provider === 'local-openai' ? null : createGeminiClient(activeKey);
      const modelLabel =
        provider === 'local-openai'
          ? localModel || 'local-model'
          : geminiModel || DEFAULT_GEMINI_MODEL;

      const priorAgentDrafts: Array<{ agentId: AgentId; content: string }> = [];
      const isMulti = plannedAgents.length > 1;

      for (let i = 0; i < plannedAgents.length; i++) {
        if (abortController.signal.aborted) break;
        const agentId = plannedAgents[i];
        const startedAt = Date.now();

        sendSse(res, {
          type: 'agent_start',
          agentId,
          modelLabel,
          index: i,
          total: plannedAgents.length,
        });

        const systemInstruction = buildAgentSystemInstruction(
          agentId,
          language,
          isMulti,
          i,
          plannedAgents.length
        );

        const transcript = buildConversationTranscript(messages, priorAgentDrafts);
        const promptInput = `${transcript}

---
INSTRUKSI GILIRAN SAAT INI:
Berikan kontribusi terbaik Anda sebagai ${AGENTS[agentId].handle} (${AGENTS[agentId].roleLabel}) untuk menjawab permintaan pengguna terakhir di atas.${
          isMulti && i > 0
            ? ' Integrasikan dan lanjutkan analisis dari rekan agen sebelumnya pada giliran ini tanpa pengulangan yang tidak perlu.'
            : ''
        }`;

        let outputText = '';
        if (provider === 'local-openai') {
          outputText = await streamLocalOpenAiTurn({
            baseUrl: localEndpoint,
            model: localModel,
            systemInstruction,
            promptInput,
            signal: abortController.signal,
            onDelta: (text) => {
              sendSse(res, { type: 'agent_delta', agentId, text });
            },
          });
        } else if (ai) {
          outputText = await streamGeminiTurn({
            ai,
            model: modelLabel,
            systemInstruction,
            promptInput,
            signal: abortController.signal,
            onDelta: (text) => {
              sendSse(res, { type: 'agent_delta', agentId, text });
            },
          });
        }

        const durationMs = Date.now() - startedAt;
        if (outputText.trim()) {
          priorAgentDrafts.push({ agentId, content: outputText.trim() });
        }

        sendSse(res, {
          type: 'agent_done',
          agentId,
          durationMs,
          modelLabel,
        });
      }

      sendSse(res, { type: 'done' });
      res.end();
    } catch (err) {
      if (!abortController.signal.aborted) {
        sendSse(res, { type: 'error', message: formatReadableError(err) });
        sendSse(res, { type: 'done' });
      }
      if (!res.writableEnded) res.end();
    }
  });

  // Mount Vite middleware in dev, or serve static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(__dirname, 'dist');

  if (!isProd || !fs.existsSync(distPath)) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EnterpriseBench server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
