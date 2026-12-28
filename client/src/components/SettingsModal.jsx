import { useEffect, useRef } from 'react';
import { X, Sparkles } from 'lucide-react';
import {
    getAIProvider,
    getAIModel,
    hasActiveKey,
    PROVIDERS,
    getModelMeta,
} from '../utils/aiHeaders.jsx';
import AIModelStudio from './AIModelStudio.jsx';

/**
 * Accessible native `<dialog>` modal wrapping SkyPilot's AI Model Studio.
 * Uses native `showModal()`, `closedby="any"` (with Safari pointer-outside fallback),
 * `Esc` dismissal, and `overscroll-behavior: contain`.
 */
export default function SettingsModal({ open, onClose }) {
    const dialogRef = useRef(null);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        if (open) {
            if (!dialog.open) {
                dialog.showModal();
            }
        } else if (dialog.open) {
            dialog.close();
        }
    }, [open]);

    // Sync React `open` state when native dialog closes (Esc, backdrop, or close())
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const handleClose = () => {
            if (open) onClose?.();
        };
        dialog.addEventListener('close', handleClose);
        return () => dialog.removeEventListener('close', handleClose);
    }, [open, onClose]);

    // Progressive enhancement fallback for browsers without native `closedby="any"` (Safari)
    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog || !open || 'closedBy' in HTMLDialogElement.prototype) return;

        const isOutside = (e) => {
            const rect = dialog.getBoundingClientRect();
            return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
        };

        let pressedOutside = false;
        const onPointerDown = (e) => { pressedOutside = isOutside(e); };
        const onPointerUp = (e) => {
            if (pressedOutside && isOutside(e) && dialog.open) {
                dialog.close();
            }
            pressedOutside = false;
        };

        dialog.addEventListener('pointerdown', onPointerDown);
        dialog.addEventListener('pointerup', onPointerUp);
        return () => {
            dialog.removeEventListener('pointerdown', onPointerDown);
            dialog.removeEventListener('pointerup', onPointerUp);
        };
    }, [open]);

    const activeProviderId = getAIProvider();
    const activeProvider = PROVIDERS.find((p) => p.id === activeProviderId);
    const activeModelMeta = getModelMeta(activeProviderId, getAIModel(activeProviderId));
    const configured = hasActiveKey();

    return (
        <dialog
            ref={dialogRef}
            className="skypilot-dialog"
            aria-labelledby="ai-studio-dialog-title"
            {...({ closedby: 'any' })}
        >
            {open && (
                <div className="skypilot-dialog-body">
                    <div className="skypilot-dialog-header">
                        <div className="skypilot-dialog-title-group">
                            <div className="skypilot-dialog-badge-icon">
                                <Sparkles size={19} color="#fff" />
                            </div>
                            <div>
                                <h1 id="ai-studio-dialog-title" className="skypilot-dialog-title">
                                    AI Settings
                                </h1>
                                <p className="skypilot-dialog-subtitle">
                                    Add an API key and SkyPilot picks the best model automatically, or use free Chrome AI
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            className="skypilot-dialog-close"
                            onClick={onClose}
                            aria-label="Close AI Model Studio"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    {configured && activeProvider && (
                        <div className="ai-active-strip">
                            <span className="ai-active-dot" />
                            <span className="ai-active-label">
                                Active: <strong>{activeProvider.label}</strong>
                            </span>
                            <span className="ai-active-model-pill">
                                {activeModelMeta?.shortLabel || getAIModel(activeProviderId)}
                            </span>
                        </div>
                    )}

                    <AIModelStudio variant="settings" onSuccess={onClose} />

                    {!configured && (
                        <button
                            type="button"
                            className="ai-studio-skip"
                            onClick={onClose}
                        >
                            Set up later
                        </button>
                    )}
                </div>
            )}
        </dialog>
    );
}
