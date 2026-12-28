import { useEffect, useState } from 'react';
import { Toaster, toast } from 'sonner';
import { RefreshCw, X, ArrowUpCircle } from 'lucide-react';

const UPDATE_TOAST_ID = 'skypilot-pwa-update';

let registeredUpdateChecker = null;

/**
 * Called by `main.jsx` when the PWA ServiceWorkerRegistration is available.
 */
export function registerUpdateChecker(checkerFn) {
    registeredUpdateChecker = typeof checkerFn === 'function' ? checkerFn : null;
}

/**
 * Trigger a manual PWA update check (e.g. from Settings → Display & Updates).
 * Returns `{ status: 'checked' | 'unsupported' | 'error', hasWaiting?: boolean }`.
 */
export async function checkForPwaUpdate({ showFeedback = true } = {}) {
    if (!registeredUpdateChecker) {
        if (showFeedback) {
            toast('SkyPilot is running the latest build.', {
                description: 'Live PWA updates activate automatically in production builds.',
            });
        }
        return { status: 'unsupported' };
    }

    const result = await registeredUpdateChecker();
    if (showFeedback) {
        if (result?.status === 'error') {
            toast.error('Could not reach update server', {
                description: 'Check your connection and try again.',
            });
        } else if (!result?.hasWaiting) {
            toast.success('SkyPilot is up to date', {
                description: 'Automatic checks also run on tab focus, wake, and every 3 min.',
            });
        }
    }
    return result;
}

export { toast };

function useDocumentTheme() {
    const [theme, setTheme] = useState(
        () => document.documentElement.getAttribute('data-theme') || 'dark'
    );

    useEffect(() => {
        const root = document.documentElement;
        const sync = () => setTheme(root.getAttribute('data-theme') || 'dark');
        sync();
        const observer = new MutationObserver(sync);
        observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
        return () => observer.disconnect();
    }, []);

    return theme;
}

export default function UpdateToast({ needRefresh, updateServiceWorker }) {
    const theme = useDocumentTheme();

    useEffect(() => {
        if (!needRefresh) return;

        toast.custom(
            (t) => (
                <div
                    role="status"
                    aria-live="polite"
                    className="sp-glass flex items-center gap-3 rounded-2xl p-3.5 text-xs w-[min(360px,calc(100vw-32px))]"
                    style={{
                        borderColor: 'var(--accent-border)',
                        color: 'var(--text-primary)',
                    }}
                >
                    <div
                        className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center badge-accent"
                        aria-hidden="true"
                    >
                        <ArrowUpCircle size={18} strokeWidth={2.2} />
                    </div>

                    <div className="flex-1 min-w-0">
                        <div className="font-semibold font-display text-[13px] leading-tight">
                            SkyPilot Update Ready
                        </div>
                        <div
                            className="text-[11.5px] mt-0.5 leading-snug"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            Detected live — tap to load the latest build.
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => {
                            toast.dismiss(t);
                            updateServiceWorker(true);
                        }}
                        className="press inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0"
                        style={{
                            background: 'var(--accent-solid)',
                            color: '#ffffff',
                        }}
                    >
                        <RefreshCw size={12} strokeWidth={2.4} />
                        Update
                    </button>

                    <button
                        type="button"
                        onClick={() => toast.dismiss(t)}
                        aria-label="Dismiss update notification"
                        className="press w-7 h-7 rounded-lg shrink-0 flex items-center justify-center"
                        style={{
                            background: 'var(--bg-subtle)',
                            border: '1px solid var(--border-hairline)',
                            color: 'var(--text-muted)',
                        }}
                    >
                        <X size={13} strokeWidth={2.4} />
                    </button>
                </div>
            ),
            {
                id: UPDATE_TOAST_ID,
                duration: Infinity,
            }
        );
    }, [needRefresh, updateServiceWorker]);

    return (
        <Toaster
            position="bottom-right"
            theme={theme === 'light' ? 'light' : 'dark'}
            gap={10}
            toastOptions={{
                style: {
                    background: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border-hairline)',
                    boxShadow: 'var(--shadow-float)',
                    fontFamily: 'var(--font-body)',
                },
            }}
        />
    );
}
