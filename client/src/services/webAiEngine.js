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
 * If a model was cut off mid-thought, returns any trailing text outside think tags cleanly.
 */
function stripThinkBlocks(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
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
 * Salvage completed YYYY-MM-DD day verdict objects if a local model hit max_tokens mid-JSON.
 */
function salvagePartialDaysJson(cleaned) {
  const days = {};
  const dayRegex = /"(\d{4}-\d{2}-\d{2})"\s*:\s*(\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/g;
  let match;
  while ((match = dayRegex.exec(cleaned)) !== null) {
    try {
      days[match[1]] = JSON.parse(match[2]);
    } catch {
      // skip incomplete object
    }
  }
  return Object.keys(days).length > 0 ? { days } : null;
}

/**
 * Helper to strip think blocks + markdown code fences and extract valid JSON.
 */
export function parseJsonSafely(rawText) {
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
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
      } catch {
        // Fall through to partial-day salvage
      }
    }
    const salvaged = salvagePartialDaysJson(cleaned);
    if (salvaged) return salvaged;
    throw new Error('Local AI model returned malformed or truncated JSON');
  }
}

/**
 * Generates structured JSON output locally via WebLLM.
 * For Qwen3 models, disables thinking both via `extra_body` and Qwen3's native `/no_think` switch,
 * and falls back cleanly without `response_format` if WebLLM's grammar sampler fails or returns empty.
 */
export async function generateStructuredJson({
  modelId: requestedModelId,
  systemPrompt,
  userPrompt,
  temperature = 0.2,
  maxTokens = 1800,
}) {
  const loaded = await ensureModelLoaded(requestedModelId);
  const isQwen3 = loaded.modelId.startsWith('Qwen3');

  updateState({
    status: 'generating',
    activeModelId: loaded.modelId,
    progressText: `Running on-device inference (${loaded.modelId})...`,
  });

  const buildMessages = () => {
    const msgs = [];
    if (systemPrompt) {
      msgs.push({ role: 'system', content: systemPrompt });
    }
    // Qwen3 supports `/no_think` directly in the user turn across all WebLLM builds
    const effectiveUserPrompt = isQwen3 && !userPrompt.includes('/no_think')
      ? `${userPrompt}\n/no_think`
      : userPrompt;
    msgs.push({ role: 'user', content: effectiveUserPrompt });
    return msgs;
  };

  const runCompletion = async (useJsonMode) => {
    const reqPayload = {
      messages: buildMessages(),
      temperature,
      max_tokens: maxTokens,
      ...(useJsonMode ? { response_format: { type: 'json_object' } } : {}),
      ...(isQwen3 ? { extra_body: { enable_thinking: false } } : {}),
    };
    const response = await loaded.engine.chat.completions.create(reqPayload);
    const raw = response.choices?.[0]?.message?.content || '';
    return parseJsonSafely(raw);
  };

  try {
    // Attempt 1: Grammar-constrained JSON mode (fast when supported)
    // For Qwen3 on WebLLM, xgrammar `json_object` can occasionally conflict with `<think>` tokens;
    // if Attempt 1 fails or returns empty/malformed JSON, automatically retry once unconstrained.
    try {
      const data = await runCompletion(true);
      return { data, usedModel: loaded.modelId };
    } catch (firstErr) {
      console.warn(`[webAiEngine] JSON mode failed on ${loaded.modelId} (${firstErr.message}); retrying without grammar constraint…`);
      updateState({
        status: 'generating',
        activeModelId: loaded.modelId,
        progressText: `Retrying on-device inference (${loaded.modelId})...`,
      });
      const data = await runCompletion(false);
      return { data, usedModel: loaded.modelId };
    }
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
  const isQwen3 = loaded.modelId.startsWith('Qwen3');

  updateState({
    status: 'generating',
    activeModelId: loaded.modelId,
    progressText: `Generating response (${loaded.modelId})...`,
  });

  try {
    const effectiveMessages = isQwen3
      ? messages.map((m, idx) =>
          idx === messages.length - 1 && m.role === 'user' && !String(m.content || '').includes('/no_think')
            ? { ...m, content: `${m.content}\n/no_think` }
            : m
        )
      : messages;

    const reqPayload = {
      messages: effectiveMessages,
      temperature,
      max_tokens: maxTokens,
      stream: true,
      ...(isQwen3 ? { extra_body: { enable_thinking: false } } : {}),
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
