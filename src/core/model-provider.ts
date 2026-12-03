export const MAX_PROMPT_BYTES = 1_024;
export const CONTEXT_TOKENS = 2_048;
export const DEFAULT_OUTPUT_TOKENS = 128;
export const MAX_OUTPUT_TOKENS = 256;

export interface GenerationRequest {
  model: string;
  prompt: string;
  maxTokens: number;
  responseSchema?: Record<string, unknown>;
  signal?: AbortSignal | undefined;
  onText?: ((text: string, signal: AbortSignal) => Promise<void>) | undefined;
}

export interface GenerationResult {
  model: string;
  text: string;
  finishReason: 'stop' | 'length';
  usage: {
    promptTokens: number;
    outputTokens: number;
    loadMs: number;
    totalMs: number;
  };
}

export interface ModelProvider {
  listModels(signal?: AbortSignal): Promise<string[]>;
  generate(request: GenerationRequest): Promise<GenerationResult>;
}
