import { getAIModel, PROVIDER_MODELS } from '../utils/aiHeaders.jsx';
import { detectWebAiCapabilities } from './webAiCapabilities.js';

const DEFAULT_LOCAL_MODEL = 'Qwen3-4B-q4f16_1-MLC';

let mlcWorker = null;
let mlcEngine = null;
let loadedMlcModelId = null;
let loadingPromise = null;
let loadingModelId = null;

const state = {
  status: 'idle', // 'idle' | 'loading' | 'ready' | 'generating' | 'error'
  activeModelId: null,
  progress: 0, // 0..1
  progressText: '',
  error: null,
};

const listeners = new Set();

function updateState(patch) {
  Object.assign(state, patch);
  for (const listener of listeners) {
    try {
      listener({ ...state });
    } catch {
      // ignore listener errors
    }
  }
}

export function getWebAiState() {
  return { ...state };
}

export function subscribeWebAiState(listener) {
  listeners.add(listener);
  listener({ ...state });
  return () => listeners.delete(listener);
}

/**
 * Strip any `<think>...</think>` reasoning blocks emitted by reasoning-capable local models.
 */
function stripThinkBlocks(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trimStart();
}

/**
 * Resolves the effective curated WebGPU model ID to load.
 * Auto-migrates any legacy/unsupported saved IDs to `Qwen3-4B-q4f16_1-MLC`.
 */
function resolveExecutableWebAiModel(requestedModelId) {
  const curatedIds = new Set((PROVIDER_MODELS.webai || []).map((m) => m.id));
  const candidate = requestedModelId || getAIModel('webai') || DEFAULT_LOCAL_MODEL;
  return curatedIds.has(candidate) ? candidate : DEFAULT_LOCAL_MODEL;
}

/**
 * Ensures the specified local WebGPU model is loaded and ready for inference.
 */
export async function ensureModelLoaded(requestedModelId) {
  const modelId = resolveExecutableWebAiModel(requestedModelId);

  if (mlcEngine && loadedMlcModelId === modelId) {
    updateState({
      status: 'ready',
      activeModelId: modelId,
      progress: 1,
      progressText: `${modelId} ready in WebGPU memory`,
      error: null,
    });
    return { type: 'webllm', engine: mlcEngine, modelId };
  }

  if (loadingPromise && loadingModelId === modelId) {
    return loadingPromise;
  }

  loadingModelId = modelId;
  loadingPromise = (async () => {
    try {
      const caps = await detectWebAiCapabilities();
      if (!caps.webGpuSupported) {
        throw new Error(
          'WebGPU is not available in this browser. Switch to Cloud AI (Google Gemini offers a free tier) in AI Model Studio.'
        );
      }

      updateState({
        status: 'loading',
        activeModelId: modelId,
        progress: 0.02,
        progressText: `Initializing WebGPU engine for ${modelId}...`,
        error: null,
      });

      const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm');

      const onProgress = (report) => {
        const pct = typeof report.progress === 'number' ? report.progress : 0;
        updateState({
          status: 'loading',
          activeModelId: modelId,
          progress: pct,
          progressText: report.text || `Loading ${modelId} (${Math.round(pct * 100)}%)...`,
          error: null,
        });
      };

      if (!mlcWorker) {
        mlcWorker = new Worker(new URL('../workers/webLlmWorker.js', import.meta.url), {
          type: 'module',
        });
      }

      if (!mlcEngine) {
        mlcEngine = await CreateWebWorkerMLCEngine(mlcWorker, modelId, {
          initProgressCallback: onProgress,
        });
      } else {
        mlcEngine.setInitProgressCallback(onProgress);
        await mlcEngine.reload(modelId);
      }

      loadedMlcModelId = modelId;
      await detectWebAiCapabilities({ forceRefresh: true });

      updateState({
        status: 'ready',
        activeModelId: modelId,
        progress: 1,
        progressText: `${modelId} ready on WebGPU`,
        error: null,
      });

      return { type: 'webllm', engine: mlcEngine, modelId };
    } catch (err) {
      loadedMlcModelId = null;
      updateState({
        status: 'error',
        activeModelId: modelId,
        progress: 0,
        progressText: '',
        error: err.message || 'Failed to initialize local WebAI model',
      });
      throw err;
    } finally {
      loadingPromise = null;
      loadingModelId = null;
    }
  })();

  return loadingPromise;
}

/**
 * Helper to strip think blocks + markdown code fences and extract valid JSON.
 */
function parseJsonSafely(rawText) {
  const withoutThink = stripThinkBlocks(rawText);
  if (!withoutThink || typeof withoutThink !== 'string') {
    throw new Error('Empty response from local AI model');
  }
  const cleaned = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Local AI model returned malformed JSON');
  }
}

/**
 * Generates structured JSON output locally via WebLLM (`response_format: { type: 'json_object' }`).
 */
export async function generateStructuredJson({
  modelId: requestedModelId,
  systemPrompt,
  userPrompt,
  temperature = 0.2,
  maxTokens = 950,
}) {
  const loaded = await ensureModelLoaded(requestedModelId);
  updateState({
    status: 'generating',
    activeModelId: loaded.modelId,
    progressText: `Running on-device inference (${loaded.modelId})...`,
  });

  try {
    const messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push({ role: 'user', content: userPrompt });

    const reqPayload = {
      messages,
      temperature,
      max_tokens: maxTokens,
      response_format: { type: 'json_object' },
      ...(loaded.modelId.startsWith('Qwen3') ? { extra_body: { enable_thinking: false } } : {}),
    };

    const response = await loaded.engine.chat.completions.create(reqPayload);
    const raw = response.choices?.[0]?.message?.content || '{}';
    return {
      data: parseJsonSafely(raw),
      usedModel: loaded.modelId,
    };
  } finally {
    updateState({
      status: 'ready',
      activeModelId: loaded.modelId,
      progress: 1,
      progressText: `${loaded.modelId} ready`,
    });
  }
}

/**
 * Runs a streaming chat completion locally on WebGPU.
 */
export async function generateChatStream({
  modelId: requestedModelId,
  messages,
  temperature = 0.4,
  maxTokens = 700,
  onChunk,
}) {
  const loaded = await ensureModelLoaded(requestedModelId);
  updateState({
    status: 'generating',
    activeModelId: loaded.modelId,
    progressText: `Generating response (${loaded.modelId})...`,
  });

  try {
    const reqPayload = {
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: true,
      ...(loaded.modelId.startsWith('Qwen3') ? { extra_body: { enable_thinking: false } } : {}),
    };

    const chunks = await loaded.engine.chat.completions.create(reqPayload);

    let rawFull = '';
    let prevVisible = '';
    for await (const chunk of chunks) {
      const delta = chunk.choices?.[0]?.delta?.content || '';
      if (delta) {
        rawFull += delta;
        const visible = stripThinkBlocks(rawFull);
        if (visible.length > prevVisible.length) {
          const visibleDelta = visible.slice(prevVisible.length);
          prevVisible = visible;
          if (onChunk) onChunk(visibleDelta, visible);
        }
      }
    }

    const finalReply = stripThinkBlocks(rawFull).trim();
    return {
      reply: finalReply || 'No response generated.',
      usedModel: loaded.modelId,
    };
  } finally {
    updateState({
      status: 'ready',
      activeModelId: loaded.modelId,
      progress: 1,
      progressText: `${loaded.modelId} ready`,
    });
  }
}

/**
 * Deletes a cached WebLLM model from browser storage (IndexedDB / Cache Storage)
 * and unloads it if active.
 */
export async function deleteCachedModel(modelId) {
  if (!modelId) return;

  const { deleteModelAllInfoInCache } = await import('@mlc-ai/web-llm');
  if (mlcEngine && loadedMlcModelId === modelId) {
    try {
      await mlcEngine.unload();
    } catch {
      // ignore unload error
    }
    loadedMlcModelId = null;
    updateState({
      status: 'idle',
      activeModelId: null,
      progress: 0,
      progressText: '',
    });
  }
  await deleteModelAllInfoInCache(modelId);
  return detectWebAiCapabilities({ forceRefresh: true });
}
