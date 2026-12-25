import { PROVIDER_MODELS } from '../utils/aiHeaders.jsx';

const DEFAULT_LOCAL_MODEL = 'Qwen3-4B-q4f16_1-MLC';
const PRO_LOCAL_MODEL = 'Qwen3-8B-q4f16_1-MLC';

let cachedCapabilities = null;

/**
 * Inspects browser support for WebGPU (WebLLM), GPU memory limits, storage quota,
 * and which of our 2 curated high-capability local models are already cached.
 */
export async function detectWebAiCapabilities({ forceRefresh = false } = {}) {
  if (cachedCapabilities && !forceRefresh) {
    return cachedCapabilities;
  }

  const result = {
    webGpuSupported: false,
    gpuVendor: null,
    gpuArchitecture: null,
    maxStorageBufferMB: 0,
    maxBufferMB: 0,
    storageQuotaMB: 0,
    storageUsageMB: 0,
    storageFreeMB: 0,
    cachedModels: {},
    recommendedModelId: DEFAULT_LOCAL_MODEL,
    recommendationReason: 'Best balance of high-accuracy flight reasoning and laptop compatibility (~2.4 GB cached once).',
    anySupported: false,
  };

  // 1. Check WebGPU support & limits
  try {
    if (typeof navigator !== 'undefined' && 'gpu' in navigator && typeof navigator.gpu?.requestAdapter === 'function') {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        result.webGpuSupported = true;
        const maxStorageBinding = adapter.limits?.maxStorageBufferBindingSize || 0;
        const maxBuffer = adapter.limits?.maxBufferSize || 0;
        result.maxStorageBufferMB = Math.round(maxStorageBinding / (1024 * 1024));
        result.maxBufferMB = Math.round(maxBuffer / (1024 * 1024));

        if (adapter.info) {
          result.gpuVendor = adapter.info.vendor || null;
          result.gpuArchitecture = adapter.info.architecture || adapter.info.description || null;
        }
      }
    }
  } catch {
    result.webGpuSupported = false;
  }

  // 2. Check browser Storage Quota
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.estimate === 'function') {
      const estimate = await navigator.storage.estimate();
      const quota = estimate.quota || 0;
      const usage = estimate.usage || 0;
      result.storageQuotaMB = Math.round(quota / (1024 * 1024));
      result.storageUsageMB = Math.round(usage / (1024 * 1024));
      result.storageFreeMB = Math.max(0, result.storageQuotaMB - result.storageUsageMB);
    }
  } catch {
    // Ignore storage estimate failure
  }

  // 3. Check which curated local models are already cached in IndexedDB / CacheStorage
  if (result.webGpuSupported) {
    try {
      const { hasModelInCache } = await import('@mlc-ai/web-llm');
      const webAiModels = PROVIDER_MODELS.webai || [];
      await Promise.all(
        webAiModels
          .filter((m) => m.executionTarget === 'client-webgpu')
          .map(async (m) => {
            try {
              const isCached = await hasModelInCache(m.id);
              result.cachedModels[m.id] = Boolean(isCached);
            } catch {
              result.cachedModels[m.id] = false;
            }
          })
      );
    } catch {
      // Ignore cache inspection error
    }
  }

  // 4. Compute Hardware-Aware Recommendation across the 2 curated models
  result.anySupported = result.webGpuSupported;

  if (result.cachedModels[PRO_LOCAL_MODEL]) {
    result.recommendedModelId = PRO_LOCAL_MODEL;
    result.recommendationReason = 'Qwen 3 8B is already cached on your device for maximum offline accuracy.';
  } else if (result.cachedModels[DEFAULT_LOCAL_MODEL]) {
    result.recommendedModelId = DEFAULT_LOCAL_MODEL;
    result.recommendationReason = 'Qwen 3 4B is already cached on your device and ready for instant offline forecasts.';
  } else if (result.webGpuSupported) {
    if (result.maxBufferMB >= 4096) {
      result.recommendedModelId = DEFAULT_LOCAL_MODEL;
      result.recommendationReason = 'Your GPU supports both curated models. Qwen 3 4B is fastest; choose Qwen 3 8B for maximum local accuracy.';
    } else {
      result.recommendedModelId = DEFAULT_LOCAL_MODEL;
      result.recommendationReason = 'Qwen 3 4B is recommended for your GPU — strong flight reasoning in a ~2.4 GB one-time cache.';
    }
  } else {
    result.recommendationReason = 'WebGPU is unavailable in this browser. Use a free-tier Google Gemini API key under Cloud AI instead.';
  }

  cachedCapabilities = result;
  return result;
}
