export type AgentId =
  | 'EnterpriseArch'
  | 'BenchmarkDesigner'
  | 'EvalScriptEngineer'
  | 'ResearchWriter';

export type TargetMode = 'auto-collab' | AgentId;

export type ProviderMode = 'server-gemini' | 'custom-gemini' | 'local-openai';

export type AcademicLanguage = 'id' | 'en';

export interface AttachmentFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  content: string;
  truncated?: boolean;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  agentId?: AgentId;
  content: string;
  timestamp: number;
  attachments?: AttachmentFile[];
  durationMs?: number;
  modelLabel?: string;
  provider?: ProviderMode;
  isStreaming?: boolean;
  pinnedToDraft?: boolean;
}

export interface AppSettings {
  provider: ProviderMode;
  customGeminiKey: string;
  geminiModel: string;
  localEndpoint: string;
  localModel: string;
  localUseBrowserDirect: boolean;
  language: AcademicLanguage;
  maxAutoAgents: number;
}

export interface ServerConfigStatus {
  hasServerGeminiKey: boolean;
  defaultModel: string;
}

export interface AgentDefinition {
  id: AgentId;
  handle: string;
  shortCode: string;
  name: string;
  roleLabel: string;
  summary: string;
  colorText: string;
  colorBg: string;
  colorBorder: string;
  colorDot: string;
  systemPrompt: string;
}

export type StreamEvent =
  | { type: 'plan'; agents: AgentId[]; reason: string }
  | { type: 'agent_start'; agentId: AgentId; modelLabel: string; index: number; total: number }
  | { type: 'agent_delta'; agentId: AgentId; text: string }
  | { type: 'agent_done'; agentId: AgentId; durationMs: number; modelLabel: string }
  | { type: 'error'; message: string; agentId?: AgentId }
  | { type: 'done' };
