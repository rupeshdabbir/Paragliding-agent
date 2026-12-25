/**
 * Unified AI client — multi-provider with full function/tool calling,
 * real-time token streaming (`onChunk`), tool progress hooks (`onToolStart`),
 * and automatic fallback chains across Gemini, OpenAI, Grok, and Anthropic.
 *
 * Driven by shared/aiCatalog.js so newly discovered cloud models work automatically.
 */

import { getSmartFallbackChain, recordModelFailure, recordModelSuccess } from './modelHealth.js';

const OPENAI_BASE_URLS = {
    openai: undefined, // use SDK default
    grok: 'https://api.x.ai/v1',
};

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
}) {
    if (!apiKey) {
        throw new Error(`No API key found for ${provider}. Please configure your key in AI Model Studio.`);
    }
    const { default: OpenAI } = await import('openai');

    const client = new OpenAI({
        apiKey,
        baseURL: OPENAI_BASE_URLS[provider],
    });
    const fallbackChain = getSmartFallbackChain(provider, preferredModel, apiKey);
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
                    if (onToolStart) onToolStart(name, args);

                    const handler = toolHandlers[name];
                    if (!handler) {
                        toolResults.push({ tool: name, args, error: `Unknown tool: ${name}` });
                        return {
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify({ error: `Unknown tool: ${name}` }),
                        };
                    }

                    console.log(`[${provider}] Calling tool: ${name}`, args);
                    try {
                        const result = await handler(args);
                        toolResults.push({ tool: name, args, result });
                        return {
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify(result),
                        };
                    } catch (err) {
                        console.error(`[${provider}] Tool error (${name}):`, err.message);
                        toolResults.push({ tool: name, args, error: err.message });
                        return {
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify({ error: err.message }),
                        };
                    }
                })
            );

            oaiMessages.push(...toolResponses);
            if (onStatus) onStatus('Synthesizing flight brief ✨');
        }

        return { reply: 'I reached the maximum number of reasoning steps. Please try again.', toolResults, usedModel: model };
    };

    let lastErr;
    for (let i = 0; i < fallbackChain.length; i++) {
        const model = fallbackChain[i];
        try {
            const result = await attemptWithModel(model);
            recordModelSuccess(provider, apiKey, model);
            return result;
        } catch (err) {
            lastErr = err;
            const info = recordModelFailure(provider, apiKey, model, err);
            if (info.eligible && i < fallbackChain.length - 1) {
                console.warn(`[${provider}] ${model} fallback (${info.reason}, cooldown ${info.cooldownSeconds}s): ${(err.message || '').slice(0, 100)}. Trying ${fallbackChain[i + 1]}`);
                continue;
            }
            throw err;
        }
    }
    throw lastErr;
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
}) {
    if (!apiKey) {
        throw new Error('No API key found for Anthropic Claude. Please configure your key in AI Model Studio.');
    }
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    const client = new Anthropic({ apiKey });
    const fallbackChain = getSmartFallbackChain('anthropic', preferredModel, apiKey);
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
                        if (onToolStart) onToolStart(name, input || {});

                        const handler = toolHandlers[name];
                        if (!handler) {
                            toolResults.push({ tool: name, args: input, error: `Unknown tool: ${name}` });
                            return {
                                type: 'tool_result',
                                tool_use_id: id,
                                content: JSON.stringify({ error: `Unknown tool: ${name}` }),
                                is_error: true,
                            };
                        }

                        console.log(`[anthropic] Calling tool: ${name}`, input);
                        try {
                            const result = await handler(input);
                            toolResults.push({ tool: name, args: input, result });
                            return {
                                type: 'tool_result',
                                tool_use_id: id,
                                content: JSON.stringify(result),
                            };
                        } catch (err) {
                            console.error(`[anthropic] Tool error (${name}):`, err.message);
                            toolResults.push({ tool: name, args: input, error: err.message });
                            return {
                                type: 'tool_result',
                                tool_use_id: id,
                                content: JSON.stringify({ error: err.message }),
                                is_error: true,
                            };
                        }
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

    let lastErr;
    for (let i = 0; i < fallbackChain.length; i++) {
        const model = fallbackChain[i];
        try {
            const result = await attemptWithModel(model);
            recordModelSuccess('anthropic', apiKey, model);
            return result;
        } catch (err) {
            lastErr = err;
            const info = recordModelFailure('anthropic', apiKey, model, err);
            if (info.eligible && i < fallbackChain.length - 1) {
                console.warn(`[anthropic] ${model} fallback (${info.reason}, cooldown ${info.cooldownSeconds}s): ${(err.message || '').slice(0, 100)}. Trying ${fallbackChain[i + 1]}`);
                continue;
            }
            throw err;
        }
    }
    throw lastErr;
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
            });
        }

        default:
            throw new Error(`Unknown AI provider: ${provider}`);
    }
}
