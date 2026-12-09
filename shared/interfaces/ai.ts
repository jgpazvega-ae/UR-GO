/** AI provider abstraction. Qwen via Ollama is the primary implementation; others can be added later. */
export interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; tool_name?: string; tool_calls?: ToolCall[] }
export interface ToolCall { function: { name: string; arguments: Record<string, unknown> } }
export interface ToolSpec { type: 'function'; function: { name: string; description: string; parameters: unknown } }

export interface ProviderModelInfo { name: string; sizeBytes?: number; parameterSize?: string; family?: string; quantization?: string; capabilities?: string[]; contextLength?: number }

export interface ProviderHealth {
  reachable: boolean;
  version?: string;
  error?: string;
  errorKind?: 'unreachable' | 'timeout' | 'http' | 'protocol';
  latencyMs?: number;
}

export interface ChatOptions { model: string; temperature?: number; numCtx?: number; think?: boolean; tools?: ToolSpec[]; signal?: AbortSignal; format?: unknown }
export interface ChatChunk { content?: string; thinking?: string; toolCalls?: ToolCall[]; done?: boolean; stats?: { promptTokens?: number; evalTokens?: number; totalMs?: number; model?: string } }

export interface AiProvider {
  readonly id: string;
  health(): Promise<ProviderHealth>;
  listModels(): Promise<ProviderModelInfo[]>;
  chatStream(messages: ChatMessage[], opts: ChatOptions): AsyncGenerator<ChatChunk>;
  embed(model: string, input: string[]): Promise<number[][]>;
}
