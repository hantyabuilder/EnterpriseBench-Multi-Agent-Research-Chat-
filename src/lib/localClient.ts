import { AGENTS, buildAgentSystemInstruction, selectCollabAgents } from './agents.ts';
import type {
  AcademicLanguage,
  AgentId,
  AppSettings,
  ChatMessage,
  StreamEvent,
  TargetMode,
} from '../types/chat.ts';

function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:8080/v1';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

function buildTranscript(
  messages: ChatMessage[],
  priorAgentDrafts: Array<{ agentId: AgentId; content: string }>
): string {
  const recent = messages.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-12);
  const parts: string[] = [];

  for (const msg of recent) {
    if (msg.role === 'user') {
      const attBlock = (msg.attachments ?? [])
        .map(
          (a) =>
            `\n\n--- LAMPIRAN DATA: ${a.name} ---\n\`\`\`\n${a.content}\n\`\`\`\n--- AKHIR LAMPIRAN ---`
        )
        .join('');
      parts.push(`[PENGGUNA]: ${msg.content}${attBlock}`);
    } else {
      const speaker = msg.agentId ? `@${msg.agentId}` : 'Tim Agen';
      const body = msg.content.length > 5000 ? `${msg.content.slice(0, 5000)}\n...` : msg.content;
      parts.push(`[${speaker}]:\n${body}`);
    }
  }

  for (const draft of priorAgentDrafts) {
    parts.push(`[OUTPUT @${draft.agentId} PADA GILIRAN INI]:\n${draft.content}`);
  }

  return parts.join('\n\n====================\n\n');
}

export async function testLocalEndpointDirect(
  baseUrl: string
): Promise<{ ok: boolean; message: string; models?: string[] }> {
  const normalized = normalizeBaseUrl(baseUrl);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${normalized}/models`, { signal: controller.signal });
    if (!res.ok) {
      return {
        ok: false,
        message: `Endpoint lokal (${normalized}) merespons status HTTP ${res.status}.`,
      };
    }
    const data = (await res.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
    const models = Array.isArray(data?.data)
      ? data.data.map((m) => m.id).filter((id): id is string => Boolean(id))
      : [];
    return {
      ok: true,
      message:
        models.length > 0
          ? `Terhubung langsung ke ${normalized}. Model: ${models.slice(0, 4).join(', ')}`
          : `Terhubung langsung ke ${normalized}.`,
      models,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `Gagal terhubung langsung ke ${normalized} (${msg}). Pastikan llama-server/Ollama aktif dan CORS mengizinkan origin aplikasi ini.`,
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function runLocalDirectStream(params: {
  messages: ChatMessage[];
  targetMode: TargetMode;
  settings: AppSettings;
  signal: AbortSignal;
  onEvent: (event: StreamEvent) => void;
}): Promise<void> {
  const { messages, targetMode, settings, signal, onEvent } = params;
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  if (!lastUser) {
    onEvent({ type: 'error', message: 'Tidak ditemukan pesan pengguna.' });
    onEvent({ type: 'done' });
    return;
  }

  let plannedAgents: AgentId[];
  let reason: string;
  if (targetMode === 'auto-collab') {
    const plan = selectCollabAgents(lastUser.content, settings.maxAutoAgents);
    plannedAgents = plan.agents;
    reason = plan.reason;
  } else {
    plannedAgents = [targetMode];
    reason = `Panggilan langsung ke ${AGENTS[targetMode].handle}`;
  }

  onEvent({ type: 'plan', agents: plannedAgents, reason });

  const base = normalizeBaseUrl(settings.localEndpoint);
  const url = `${base}/chat/completions`;
  const modelLabel = settings.localModel.trim() || 'local-model';
  const priorAgentDrafts: Array<{ agentId: AgentId; content: string }> = [];
  const isMulti = plannedAgents.length > 1;
  const language: AcademicLanguage = settings.language;

  try {
    for (let i = 0; i < plannedAgents.length; i++) {
      if (signal.aborted) break;
      const agentId = plannedAgents[i];
      const startedAt = Date.now();
      onEvent({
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
      const transcript = buildTranscript(messages, priorAgentDrafts);
      const promptInput = `${transcript}\n\n---\nINSTRUKSI GILIRAN SAAT INI:\nBerikan kontribusi terbaik Anda sebagai ${AGENTS[agentId].handle} (${AGENTS[agentId].roleLabel}) untuk menjawab permintaan pengguna terakhir di atas.`;

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelLabel,
          stream: true,
          temperature: 0.25,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: promptInput },
          ],
        }),
        signal,
      });

      if (!response.ok || !response.body) {
        const errBody = await response.text().catch(() => '');
        throw new Error(
          `Endpoint lokal ${url} gagal (${response.status}): ${errBody || response.statusText}`
        );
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
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            const delta =
              parsed?.choices?.[0]?.delta?.content ??
              parsed?.choices?.[0]?.message?.content ??
              '';
            if (delta) {
              fullText += delta;
              onEvent({ type: 'agent_delta', agentId, text: delta });
            }
          } catch {
            // Skip malformed chunks
          }
        }
      }

      if (fullText.trim()) {
        priorAgentDrafts.push({ agentId, content: fullText.trim() });
      }
      onEvent({
        type: 'agent_done',
        agentId,
        durationMs: Date.now() - startedAt,
        modelLabel,
      });
    }
  } catch (err) {
    if (!signal.aborted) {
      const msg = err instanceof Error ? err.message : String(err);
      onEvent({
        type: 'error',
        message: `Koneksi langsung ke endpoint lokal gagal: ${msg}. Pastikan llama-server/Ollama berjalan dan mendukung CORS.`,
      });
    }
  } finally {
    onEvent({ type: 'done' });
  }
}
