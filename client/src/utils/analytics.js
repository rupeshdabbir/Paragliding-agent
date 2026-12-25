import posthog from 'posthog-js';

let initialized = false;
let errorListenersAttached = false;

export function initAnalytics() {
    if (!errorListenersAttached && typeof window !== 'undefined') {
        errorListenersAttached = true;
        window.addEventListener('error', (event) => {
            trackEvent('client_runtime_error', {
                message: String(event.message || 'Unknown error').slice(0, 200),
                source: event.filename || '',
                line: event.lineno || 0,
            });
        });
        window.addEventListener('unhandledrejection', (event) => {
            const reason = event.reason instanceof Error ? event.reason.message : String(event.reason || 'Unhandled rejection');
            trackEvent('client_unhandled_rejection', {
                message: reason.slice(0, 200),
            });
        });
    }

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
