import { AiProvider, ProviderModelInfo } from '../../shared/interfaces/ai';
import { UrGoConfig } from '../../shared/configuration/config';

export interface ModelResolution {
  selected: string | null;
  reason: string;
  isQwen: boolean;
  installed: Array<ProviderModelInfo & { isQwen: boolean; isEmbedding: boolean }>;
  warnings: string[];
}

const norm = (n: string) => (n.includes(':') ? n : n + ':latest');
export const isQwen = (n: string) => /^qwen/i.test(n.split('/').pop() ?? n);
const EMBED_RE = /embed|bge|minilm|arctic-embed|nomic/i;

/**
 * Chooses the chat model from what is ACTUALLY installed on the Ollama server (never assumes a tag exists).
 * Order: configured model -> `preferredModels` (Qwen3 family by default) -> any installed Qwen -> any installed chat model.
 */
export class ModelManager {
  constructor(private provider: AiProvider, private getCfg: () => UrGoConfig) {}

  async resolve(): Promise<ModelResolution> {
    const cfg = this.getCfg().ai;
    const list = await this.provider.listModels();
    const installed = list.map((m) => ({ ...m, isQwen: isQwen(m.name), isEmbedding: EMBED_RE.test(m.name) || (m.capabilities?.includes('embedding') && !m.capabilities?.includes('completion')) === true }));
    const chat = installed.filter((m) => !m.isEmbedding);
    const has = (n: string) => chat.find((m) => norm(m.name) === norm(n))?.name;
    const warnings: string[] = [];

    if (cfg.model) {
      const m = has(cfg.model);
      if (m) return { selected: m, reason: 'configured model', isQwen: isQwen(m), installed, warnings: isQwen(m) ? [] : ['Selected model is not a Qwen model; UR GO is optimized and validated for Qwen.'] };
      warnings.push(`Configured model "${cfg.model}" is not installed on the Ollama server; falling back.`);
    }
    for (const p of cfg.preferredModels) { const m = has(p); if (m) return { selected: m, reason: `first installed model from preference list (${p})`, isQwen: isQwen(m), installed, warnings }; }
    const q = chat.find((m) => m.isQwen);
    if (q) return { selected: q.name, reason: 'first installed Qwen model', isQwen: true, installed, warnings };
    if (chat[0]) return { selected: chat[0].name, reason: 'no Qwen model installed; using the first available chat model', isQwen: false, installed, warnings: [...warnings, 'No Qwen model installed. Install one, e.g. "ollama pull qwen3:8b".'] };
    return { selected: null, reason: 'no chat model installed on the Ollama server', isQwen: false, installed, warnings: [...warnings, 'Install a Qwen model, e.g. "ollama pull qwen3:8b" (see docs/installation.md).'] };
  }
}

/** Hardware-based recommendation (documented sizes: qwen3 4b ~2.5GB, 8b ~5.2GB, 14b ~9.3GB, 30b ~19GB at Q4). */
export function recommendQwenForHardware(opts: { vramGb?: number; ramGb?: number }): { chat: string; code: string; note: string } {
  const mem = opts.vramGb && opts.vramGb > 0 ? opts.vramGb : (opts.ramGb ?? 8) * 0.6;
  const gpu = !!(opts.vramGb && opts.vramGb > 0);
  let chat = 'qwen3:4b';
  if (mem >= 24) chat = 'qwen3:30b'; else if (mem >= 12) chat = 'qwen3:14b'; else if (mem >= 7) chat = 'qwen3:8b'; else if (mem >= 3.5) chat = 'qwen3:4b'; else chat = 'qwen3:1.7b';
  return { chat, code: mem >= 24 ? 'qwen3-coder:30b' : chat, note: gpu ? 'Sized for GPU VRAM.' : 'CPU-only estimate (about 60% of RAM usable); expect slower responses.' };
}
