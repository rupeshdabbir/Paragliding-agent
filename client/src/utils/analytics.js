import posthog from 'posthog-js';

let initialized = false;

export function initAnalytics() {
    if (initialized || !import.meta.env.VITE_POSTHOG_KEY) return;
    posthog.init(import.meta.env.VITE_POSTHOG_KEY, {
        api_host: import.meta.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com',
        person_profiles: 'identified_only',
    });
    initialized = true;
}

export function trackEvent(eventName, properties = {}) {
    if (!initialized) return;
    try {
        posthog.capture(eventName, properties);
    } catch {
        // Non-fatal analytics failure
    }
}
