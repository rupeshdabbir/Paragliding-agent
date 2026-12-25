import { GoogleGenAI } from '@google/genai';

/**
 * Unified utility to instantiate the official GoogleGenAI client (`@google/genai`).
 * Strict BYOK constraint: requires a user-supplied API key from request headers.
 *
 * @param {string|null} userApiKey - The API key provided by the user
 * @returns {GoogleGenAI} The instantiated official Gemini SDK client
 * @throws {Error} If no API key is available
 */
export function getGenAI(userApiKey) {
    const keyToUse = typeof userApiKey === 'string' ? userApiKey.trim() : '';

    if (!keyToUse) {
        throw new Error('No API key found. Please provide a Gemini API Key in AI Model Studio.');
    }

    return new GoogleGenAI({ apiKey: keyToUse });
}
