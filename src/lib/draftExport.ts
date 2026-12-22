import { AGENTS, RESEARCH_TOPIC } from './agents.ts';
import type { ChatMessage } from '../types/chat.ts';

export interface ExtractedCodeArtifact {
  id: string;
  language: string;
  filename: string;
  code: string;
  sourceAgent: string;
  timestamp: number;
}

const FENCED_CODE_REGEX = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;

function suggestFilename(lang: string, code: string, index: number): string {
  const lower = lang.toLowerCase();
  if (lower === 'python' || lower === 'py') {
    if (/run_enterprise_eval/.test(code) || /argparse|chat\/completions/.test(code)) {
      return 'run_enterprise_eval.py';
    }
    return index === 0 ? 'benchmark_script.py' : `benchmark_script_${index + 1}.py`;
  }
  if (lower === 'sql') {
    return index === 0 ? 'enterprise_queries.sql' : `enterprise_queries_${index + 1}.sql`;
  }
  if (lower === 'json' || lower === 'jsonl') {
    return index === 0 ? 'mcp_schemas.json' : `dataset_${index + 1}.${lower}`;
  }
  if (lower === 'bash' || lower === 'sh' || lower === 'shell') {
    return index === 0 ? 'run_local_server.sh' : `run_local_server_${index + 1}.sh`;
  }
  return `snippet_${index + 1}.${lower || 'txt'}`;
}

export function extractCodeArtifacts(messages: ChatMessage[]): ExtractedCodeArtifact[] {
  const artifacts: ExtractedCodeArtifact[] = [];
  const assistantMessages = messages.filter((m) => m.role === 'assistant' && m.content.trim());

  let pyCount = 0;
  let sqlCount = 0;
  let otherCount = 0;

  assistantMessages.forEach((msg) => {
    const regex = new RegExp(FENCED_CODE_REGEX.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(msg.content)) !== null) {
      const lang = (match[1] || 'text').toLowerCase();
      const code = (match[2] || '').trim();
      if (code.length < 40) continue;

      let idx = otherCount;
      if (lang === 'python' || lang === 'py') idx = pyCount++;
      else if (lang === 'sql') idx = sqlCount++;
      else otherCount++;

      const agentLabel = msg.agentId ? AGENTS[msg.agentId].handle : 'Tim Agen';
      artifacts.push({
        id: `${msg.id}-${artifacts.length}`,
        language: lang,
        filename: suggestFilename(lang, code, idx),
        code,
        sourceAgent: agentLabel,
        timestamp: msg.timestamp,
      });
    }
  });

  // Sort Python evaluation scripts first, then newest first
  return artifacts.sort((a, b) => {
    const aIsPy = a.language === 'python' || a.language === 'py' ? 1 : 0;
    const bIsPy = b.language === 'python' || b.language === 'py' ? 1 : 0;
    if (aIsPy !== bIsPy) return bIsPy - aIsPy;
    return b.timestamp - a.timestamp;
  });
}

export function compileResearchDraftMarkdown(messages: ChatMessage[]): string {
  const assistantMessages = messages.filter((m) => m.role === 'assistant' && m.content.trim());
  const pinned = assistantMessages.filter((m) => m.pinnedToDraft);
  const selected = pinned.length > 0 ? pinned : assistantMessages;

  const generatedDate = new Date().toISOString().slice(0, 10);

  if (selected.length === 0) {
    return `# ${RESEARCH_TOPIC}

> Draf kajian belum memiliki konten dari tim agen. Mulai diskusi di jendela chatbox atau pilih salah satu pertanyaan pemantik untuk menyusun metodologi, skrip evaluasi, dan naskah ilmiah.

**Tanggal:** ${generatedDate}
**Agen:** @EnterpriseArch, @BenchmarkDesigner, @EvalScriptEngineer, @ResearchWriter
`;
  }

  const headerLines = [
    `# ${RESEARCH_TOPIC}`,
    '',
    `**Tanggal Ekspor:** ${generatedDate}`,
    `**Cakupan:** ${
      pinned.length > 0
        ? `${pinned.length} kontribusi agen yang disematkan ke draf`
        : `Seluruh ${selected.length} kontribusi agen dari sesi riset`
    }`,
    '',
    '---',
    '',
  ];

  const bodySections = selected.map((msg) => {
    const agent = msg.agentId ? AGENTS[msg.agentId] : null;
    const sectionTitle = agent
      ? `## ${agent.handle} — ${agent.roleLabel}`
      : '## Kontribusi Tim Riset';
    const meta = msg.durationMs
      ? `*Model: ${msg.modelLabel || 'LLM'} · Waktu respons: ${(msg.durationMs / 1000).toFixed(1)}s*`
      : '';
    return [sectionTitle, meta, '', msg.content.trim(), ''].filter(Boolean).join('\n');
  });

  return `${headerLines.join('\n')}${bodySections.join('\n\n---\n\n')}\n`;
}

export function combinePythonScripts(artifacts: ExtractedCodeArtifact[]): string {
  const pyArtifacts = artifacts.filter(
    (a) => a.language === 'python' || a.language === 'py'
  );
  if (pyArtifacts.length === 0) {
    return `# Belum ada skrip Python yang dihasilkan pada sesi ini.\n# Minta @EvalScriptEngineer untuk membuat run_enterprise_eval.py di jendela chatbox.\n`;
  }
  // Return the most comprehensive / longest Python script cleanly
  const primary = [...pyArtifacts].sort((a, b) => b.code.length - a.code.length)[0];
  return primary.code + '\n';
}

export function triggerTextDownload(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
