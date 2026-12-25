import { X, Sparkles } from 'lucide-react';
import SiteForecast from '../SiteForecast.jsx';

export default function MobileForecastSheet({
    site,
    onClose,
    siteAiVerdict,
    siteLiveForecast,
    onVerdictReady,
    onForecastReady,
    isFavorite,
    onToggleFavorite,
    openChatPanel,
}) {
    return (
        <>
            <div className="bottom-sheet-overlay" onClick={onClose} />
            <div className="bottom-sheet" style={{ maxHeight: '88vh' }}>
                <div className="bottom-sheet-handle" />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 16px 12px' }}>
                    <span style={{ fontSize: '0.65rem', color: 'var(--color-sky)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                        Flyability Forecast
                    </span>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button
                            onClick={() => { openChatPanel({ ...site, aiVerdict: siteAiVerdict, liveForecast: siteLiveForecast }); onClose(); }}
                            style={{
                                display: 'flex', alignItems: 'center', gap: 5,
                                padding: '5px 10px', borderRadius: 8, border: 'none', cursor: 'pointer',
                                background: 'var(--color-sky-gradient)',
                                color: '#fff', fontSize: '0.72rem', fontWeight: 700,
                                boxShadow: '0 2px 8px rgba(0,200,255,0.3)',
                            }}
                        >
                            <Sparkles size={11} fill="currentColor" />
                            Ask SkyPilot
                        </button>
                        <button onClick={onClose} style={{
                            background: 'var(--color-border-base)', border: 'none', borderRadius: 8,
                            width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: 'pointer', color: 'var(--color-text-secondary)',
                        }}>
                            <X size={15} />
                        </button>
                    </div>
                </div>
                <div style={{ padding: '0 16px', maxHeight: 'calc(88vh - 100px)', overflowY: 'auto' }}>
                    <SiteForecast
                        site={site}
                        onClose={onClose}
                        onVerdictReady={onVerdictReady}
                        onForecastReady={onForecastReady}
                        isFavorite={isFavorite}
                        onToggleFavorite={onToggleFavorite}
                    />
                </div>
            </div>
        </>
    );
}
