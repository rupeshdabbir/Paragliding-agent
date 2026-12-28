/**
 * Unified AI client — multi-provider with full function/tool calling,
 * real-time token streaming (`onChunk`), tool progress hooks (`onToolStart`, `onStatus`),
 * shared tool execution (`executeToolCall`), and ONE shared smart adaptive fallback
 * runner (`runWithSmartFallback`) across Gemini, OpenAI, Grok, Anthropic, and aiVerdict.
 *
 * Driven by shared/aiCatalog.js so newly discovered cloud models work automatically.
 */

import { getSmartFallbackChain, recordModelFailure, recordModelSuccess } from './modelHealth.js';
import { logTelemetry } from './telemetry.js';

const OPENAI_BASE_URLS = {
    openai: undefined, // use SDK default
    grok: 'https://api.x.ai/v1',
};

/**
 * Shared smart adaptive fallback runner used by every cloud LLM surface
 * (Gemini chat, OpenAI/Grok/Anthropic chat, and 7-day / regional AI verdicts).
 */
export async function runWithSmartFallback({
    provider = 'gemini',
    preferredModel = null,
    apiKey = null,
    signal = null,
    reqId = null,
    onStatus = null,
    maxAttempts = null,
    attempt,
}) {
    const fullChain = getSmartFallbackChain(provider, preferredModel, apiKey);
    const fallbackChain = maxAttempts && maxAttempts > 0
        ? fullChain.slice(0, maxAttempts)
        : fullChain;
    let lastErr;

    for (let i = 0; i < fallbackChain.length; i++) {
        const modelName = fallbackChain[i];
        try {
            const output = await attempt(modelName);
            recordModelSuccess(provider, apiKey, modelName);
            return { output, usedModel: modelName };
        } catch (err) {
            lastErr = err;
            if (signal?.aborted) throw err;

            const isTimeout =
                err?.code === 'ETIMEDOUT' ||
                err?.name === 'TimeoutError' ||
                err?.name === 'AbortError' ||
                String(err?.message || '').toLowerCase().includes('timed out') ||
                String(err?.message || '').toLowerCase().includes('timeout');
            const classifiedErr = isTimeout
                ? Object.assign(new Error('504 model timeout'), { status: 504 })
                : err;
            const info = recordModelFailure(provider, apiKey, modelName, classifiedErr);

            logTelemetry('ai_fallback_check', {
                reqId,
                provider,
                model: modelName,
                reason: info.reason,
                eligible: info.eligible,
                cooldownSeconds: info.cooldownSeconds,
                nextModel: fallbackChain[i + 1] || null,
                error: (err?.message || '').slice(0, 140),
            }, 'warn');

            if (info.eligible && i < fallbackChain.length - 1) {
                if (onStatus) {
                    onStatus(`Switching to fallback model (${fallbackChain[i + 1]})…`);
                }
                continue;
            }
            throw err;
        }
    }

    throw lastErr || new Error(`No models available for provider ${provider}`);
}

/**
 * Shared tool execution wrapper with structured latency telemetry and safe error isolation.
 */
export async function executeToolCall({
    provider,
    model,
    name,
    args = {},
    toolHandlers = {},
    toolResults = [],
    onToolStart = null,
    reqId = null,
}) {
    if (onToolStart) onToolStart(name, args);

    const handler = toolHandlers[name];
    if (!handler) {
        logTelemetry('tool_unknown', { reqId, provider, model, tool: name }, 'warn');
        const error = `Unknown tool: ${name}`;
        toolResults.push({ tool: name, args, error });
        return { ok: false, payload: { error } };
    }

    const t0 = Date.now();
    try {
        let result = await handler(args);
        if (Array.isArray(result)) {
            result = { items: result };
        }
        logTelemetry('tool_executed', {
            reqId,
            provider,
            model,
            tool: name,
            durationMs: Date.now() - t0,
        });
        toolResults.push({ tool: name, args, result });
        return { ok: true, payload: result };
    } catch (err) {
        logTelemetry('tool_error', {
            reqId,
            provider,
            model,
            tool: name,
            durationMs: Date.now() - t0,
            error: err.message,
        }, 'error');
        toolResults.push({ tool: name, args, error: err.message });
        return { ok: false, payload: { error: err.message } };
    }
}

// ─── Tool declaration converters ──────────────────────────────────────────────

export function toOpenAITool(decl) {
    return {
        type: 'function',
        function: {
            name: decl.name,
            description: decl.description,
            parameters: decl.parameters,
        },
    };
}

export function toAnthropicTool(decl) {
    return {
        name: decl.name,
        description: decl.description,
        input_schema: decl.parameters,
    };
}

// ─── OpenAI / Grok agent loop (streaming & non-streaming) ─────────────────────

async function runOpenAIAgent({
    provider,
    apiKey,
    systemPrompt,
    messages,
    toolDeclarations,
    toolHandlers,
    preferredModel,
    onChunk = null,
    onToolStart = null,
    onStatus = null,
    signal = null,
    reqId = null,
}) {
    if (!apiKey) {
        throw new Error(`No API key found for ${provider}. Please configure your key in AI Model Studio.`);
    }
    const { default: OpenAI } = await import('openai');

    const client = new OpenAI({
        apiKey,
        baseURL: OPENAI_BASE_URLS[provider],
    });
    const tools = toolDeclarations.map(toOpenAITool);

    const attemptWithModel = async (model) => {
        const oaiMessages = [
            { role: 'system', content: systemPrompt },
            ...messages.map((m) => ({
                role: m.role === 'model' ? 'assistant' : m.role,
                content: m.content,
            })),
        ];

        const toolResults = [];
        let maxIterations = 10;

        while (maxIterations-- > 0) {
            let assistantContent = '';
            let toolCalls = [];
            let usage = null;

            if (onChunk) {
                const stream = await client.chat.completions.create({
                    model,
                    messages: oaiMessages,
                    tools,
                    tool_choice: 'auto',
                    stream: true,
                });

                const toolCallMap = new Map();
                for await (const part of stream) {
                    if (part.usage) usage = part.usage;
                    const delta = part.choices?.[0]?.delta;
                    if (!delta) continue;

                    if (delta.content) {
                        assistantContent += delta.content;
                        if (toolCallMap.size === 0) {
                            onChunk(delta.content, assistantContent);
                        }
                    }

                    if (Array.isArray(delta.tool_calls)) {
                        for (const tc of delta.tool_calls) {
                            const idx = tc.index ?? 0;
                            if (!toolCallMap.has(idx)) {
                                toolCallMap.set(idx, {
                                    id: tc.id || `call_${idx}`,
                                    type: 'function',
                                    function: { name: '', arguments: '' },
                                });
                            }
                            const entry = toolCallMap.get(idx);
                            if (tc.id) entry.id = tc.id;
                            if (tc.function?.name) entry.function.name += tc.function.name;
                            if (tc.function?.arguments) entry.function.arguments += tc.function.arguments;
                        }
                    }
                }
                toolCalls = [...toolCallMap.values()];
            } else {
                const response = await client.chat.completions.create({
                    model,
                    messages: oaiMessages,
                    tools,
                    tool_choice: 'auto',
                });
                const choice = response.choices[0];
                assistantContent = choice.message?.content || '';
                toolCalls = choice.message?.tool_calls || [];
                usage = response.usage;
            }

            const assistantMsg = {
                role: 'assistant',
                content: assistantContent || null,
                ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
            };
            oaiMessages.push(assistantMsg);

            if (toolCalls.length === 0) {
                return {
                    reply: assistantContent,
                    toolResults,
                    usage,
                    usedModel: model,
                };
            }

            const toolResponses = await Promise.all(
                toolCalls.map(async (toolCall) => {
                    const { name } = toolCall.function;
                    let args;
                    try {
                        args = JSON.parse(toolCall.function.arguments || '{}');
                    } catch {
                        args = {};
                    }
                    const { payload } = await executeToolCall({
                        provider,
                        model,
                        name,
                        args,
                        toolHandlers,
                        toolResults,
                        onToolStart,
                        reqId,
                    });
                    return {
                        role: 'tool',
                        tool_call_id: toolCall.id,
                        content: JSON.stringify(payload),
                    };
                })
            );

            oaiMessages.push(...toolResponses);
            if (onStatus) onStatus('Synthesizing flight brief ✨');
        }

        return { reply: 'I reached the maximum number of reasoning steps. Please try again.', toolResults, usedModel: model };
    };

    const { output } = await runWithSmartFallback({
        provider,
        preferredModel,
        apiKey,
        signal,
        reqId,
        onStatus,
        attempt: attemptWithModel,
    });
    return output;
}

// ─── Anthropic agent loop (streaming & non-streaming) ─────────────────────────

async function runAnthropicAgent({
    apiKey,
    systemPrompt,
    messages,
    toolDeclarations,
    toolHandlers,
    preferredModel,
    onChunk = null,
    onToolStart = null,
    onStatus = null,
    signal = null,
    reqId = null,
}) {
    if (!apiKey) {
        throw new Error('No API key found for Anthropic Claude. Please configure your key in AI Model Studio.');
    }
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const client = new Anthropic({ apiKey });
    const tools = toolDeclarations.map(toAnthropicTool);

    const attemptWithModel = async (model) => {
        const anthropicMessages = messages.map((m) => ({
            role: m.role === 'model' ? 'assistant' : m.role,
            content: m.content,
        }));

        const toolResults = [];
        let maxIterations = 10;

        while (maxIterations-- > 0) {
            let response;
            if (onChunk && typeof client.messages.stream === 'function') {
                let accumulated = '';
                const stream = client.messages.stream({
                    model,
                    max_tokens: 2048,
                    system: systemPrompt,
                    tools,
                    messages: anthropicMessages,
                });
                stream.on('text', (delta) => {
                    accumulated += delta;
                    onChunk(delta, accumulated);
                });
                response = await stream.finalMessage();
            } else {
                response = await client.messages.create({
                    model,
                    max_tokens: 2048,
                    system: systemPrompt,
                    tools,
                    messages: anthropicMessages,
                });
            }

            anthropicMessages.push({ role: 'assistant', content: response.content });

            if (response.stop_reason === 'tool_use') {
                const toolUseBlocks = response.content.filter((b) => b.type === 'tool_use');

                const toolResultBlocks = await Promise.all(
                    toolUseBlocks.map(async (toolUse) => {
                        const { id, name, input } = toolUse;
                        const { ok, payload } = await executeToolCall({
                            provider: 'anthropic',
                            model,
                            name,
                            args: input || {},
                            toolHandlers,
                            toolResults,
                            onToolStart,
                            reqId,
                        });
                        return {
                            type: 'tool_result',
                            tool_use_id: id,
                            content: JSON.stringify(payload),
                            ...(ok ? {} : { is_error: true }),
                        };
                    })
                );

                anthropicMessages.push({ role: 'user', content: toolResultBlocks });
                if (onStatus) onStatus('Synthesizing flight brief ✨');
            } else {
                const textBlocks = response.content.filter((b) => b.type === 'text');
                const reply = textBlocks.map((b) => b.text).join('\n');
                return { reply, toolResults, usage: response.usage, usedModel: model };
            }
        }

        return { reply: 'I reached the maximum number of reasoning steps. Please try again.', toolResults, usedModel: model };
    };

    const { output } = await runWithSmartFallback({
        provider: 'anthropic',
        preferredModel,
        apiKey,
        signal,
        reqId,
        onStatus,
        attempt: attemptWithModel,
    });
    return output;
}

// ─── Gemini agent loop ────────────────────────────────────────────────────────

async function runGeminiAgent({
    apiKey,
    userMessage,
    history,
    userLocation,
    pilotProfile,
    preferredModel,
    onChunk,
    onToolStart,
    onStatus,
    signal,
    reqId,
}) {
    const { runAgent } = await import('../services/gemini.js');
    return await runAgent({
        userMessage,
        history,
        userLocation,
        apiKey,
        pilotProfile,
        preferredModel,
        onChunk,
        onToolStart,
        onStatus,
        signal,
        reqId,
    });
}

// ─── Public API ───────────────────────────────────────────────────────────────

export async function runProviderAgent({
    provider = 'gemini',
    apiKey = null,
    preferredModel = null,
    userMessage,
    history = [],
    userLocation = null,
    pilotProfile = null,
    systemPrompt,
    toolDeclarations,
    toolHandlers,
    onChunk = null,
    onToolStart = null,
    onStatus = null,
    signal = null,
    reqId = null,
}) {
    switch (provider) {
        case 'gemini':
            return await runGeminiAgent({
                apiKey,
                userMessage,
                history,
                userLocation,
                pilotProfile,
                preferredModel,
                onChunk,
                onToolStart,
                onStatus,
                signal,
                reqId,
            });

        case 'openai':
        case 'grok': {
            const messages = [
                ...history,
                { role: 'user', content: userMessage },
            ];
            return await runOpenAIAgent({
                provider,
                apiKey,
                systemPrompt,
                messages,
                toolDeclarations,
                toolHandlers,
                preferredModel,
                onChunk,
                onToolStart,
                onStatus,
                signal,
                reqId,
            });
        }

        case 'anthropic': {
            const messages = [
                ...history,
                { role: 'user', content: userMessage },
            ];
            return await runAnthropicAgent({
                apiKey,
                systemPrompt,
                messages,
                toolDeclarations,
                toolHandlers,
                preferredModel,
                onChunk,
                onToolStart,
                onStatus,
                signal,
                reqId,
            });
        }

        default:
            throw new Error(`Unknown AI provider: ${provider}`);
    }
}
