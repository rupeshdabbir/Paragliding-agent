import { X } from 'lucide-react';

/**
 * Shared radius slider + site rating summary panel (used inside Desktop popover and Mobile modal).
 */
export default function RadiusFilterControl({
    distance,
    onDistanceChange,
    sitesCount,
    counts,
    onClose,
    variant = 'popover', // 'popover' | 'modal'
    placement = 'bottom', // 'bottom' | 'top' (for popover direction)
}) {
    const isModal = variant === 'modal';

    const inner = (
        <div style={{
            width: isModal ? 320 : 260,
            background: 'var(--color-surface-overlay)',
            backdropFilter: 'blur(24px)',
            border: '1px solid var(--color-border-strong)',
            borderRadius: 16,
            padding: isModal ? '24px 20px' : '16px',
            boxShadow: 'var(--color-elevation-lg)',
            animation: isModal ? 'slide-up 0.2s ease' : 'slide-down 0.2s ease',
        }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: isModal ? 20 : 16, alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: isModal ? '0.9rem' : '0.85rem', color: 'var(--color-text-heading)', fontWeight: 600 }}>
                        Search Radius
                    </span>
                    <span style={{
                        fontSize: isModal ? '0.8rem' : '0.78rem', fontWeight: 700,
                        color: 'var(--color-sky)', background: 'var(--color-sky-dim)',
                        padding: isModal ? '4px 10px' : '2px 8px', borderRadius: 8,
                    }}>
                        {distance} mi
                    </span>
                </div>
                <button onClick={onClose} style={{
                    background: 'transparent', border: 'none', color: 'var(--color-text-muted)',
                    cursor: 'pointer', padding: 4, borderRadius: 6,
                }}>
                    <X size={isModal ? 16 : 14} />
                </button>
            </div>

            <input
                type="range"
                min={5}
                max={60}
                step={5}
                value={distance}
                onChange={(e) => onDistanceChange(parseInt(e.target.value, 10))}
                style={{
                    width: '100%', appearance: 'none', height: isModal ? 6 : 4,
                    background: `linear-gradient(to right, var(--color-sky) ${(distance - 5) / (60 - 5) * 100}%, var(--color-border-base) ${(distance - 5) / (60 - 5) * 100}%)`,
                    borderRadius: 100, outline: 'none', cursor: 'pointer', margin: `0 0 ${isModal ? 24 : 20}px 0`,
                }}
            />

            {sitesCount > 0 && (
                <div style={{ background: 'var(--color-surface-3)', borderRadius: 12, padding: isModal ? 14 : 12, border: '1px solid var(--color-border-subtle)' }}>
                    <div style={{ fontSize: isModal ? '0.8rem' : '0.72rem', color: 'var(--color-text-muted)', marginBottom: isModal ? 12 : 10, textAlign: 'center', fontWeight: 500 }}>
                        {sitesCount} sites found
                    </div>
                    <div style={{ display: 'flex', gap: isModal ? 8 : 6 }}>
                        {[
                            ['GO', counts.GO, 'var(--color-go)'],
                            ['MARG.', counts.MARGINAL, 'var(--color-marginal)'],
                            ['NO-GO', counts.NO_GO, 'var(--color-no-go)'],
                        ].map(([label, count, color]) => (
                            <div key={label} style={{ textAlign: 'center', flex: 1, background: 'var(--color-surface-3)', padding: isModal ? '10px 4px' : '8px 4px', borderRadius: 8 }}>
                                <div style={{ fontSize: isModal ? '1.2rem' : '1.05rem', fontWeight: 700, color, fontFamily: 'var(--font-heading)' }}>{count}</div>
                                <div style={{ fontSize: isModal ? '0.65rem' : '0.6rem', color: 'var(--color-text-dim)', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: isModal ? 4 : 2 }}>{label}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );

    if (isModal) {
        return (
            <div
                style={{
                    position: 'fixed', inset: 0, zIndex: 10000,
                    background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    backdropFilter: 'blur(3px)',
                }}
                onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
            >
                {inner}
            </div>
        );
    }

    return (
        <div
            style={
                placement === 'top'
                    ? { position: 'absolute', bottom: 48, right: 0, zIndex: 10000 }
                    : { position: 'absolute', top: 48, right: 0, zIndex: 10000 }
            }
        >
            {inner}
        </div>
    );
}
