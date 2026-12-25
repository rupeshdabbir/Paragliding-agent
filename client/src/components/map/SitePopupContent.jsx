import { Star, Sparkles, Wind } from 'lucide-react';
import { FlyabilityBadge } from '../FlyabilityBadge.jsx';

export default function SitePopupContent({
    site,
    isFavorite,
    onToggleFavorite,
    onOpenForecast,
    onAskAi,
    outsideRadius = false,
}) {
    return (
        <div style={{ minWidth: 210, fontFamily: 'var(--font-body)' }}>
            <div style={{ fontWeight: 700, marginBottom: 5, color: 'var(--color-text-heading)', fontSize: '0.9rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span>{site.name}</span>
                <button
                    onClick={(e) => { e.stopPropagation(); onToggleFavorite(site); }}
                    style={{
                        background: 'transparent', border: 'none', cursor: 'pointer',
                        padding: '0 4px', display: 'flex', alignItems: 'center',
                        color: isFavorite ? 'var(--color-amber)' : 'var(--color-text-dim)',
                    }}
                >
                    <Star size={14} fill={isFavorite ? 'var(--color-amber)' : 'none'} />
                </button>
            </div>

            {!outsideRadius && site.rating && (
                <div style={{ marginBottom: 7, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <FlyabilityBadge rating={site.rating} size="sm" />
                    {site._aiRated && (
                        <span style={{ fontSize: '0.62rem', color: 'var(--color-sky)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 2 }}>
                            <Sparkles size={9} /> AI
                        </span>
                    )}
                    {site.shearRisk && site.shearRisk !== 'LOW' && (
                        <span style={{
                            fontSize: '0.6rem', fontWeight: 700, padding: '1px 6px', borderRadius: 99,
                            background: site.shearRisk === 'SEVERE' ? 'var(--color-no-go-dim)' : 'var(--color-marginal-dim)',
                            color: site.shearRisk === 'SEVERE' ? 'var(--color-no-go)' : 'var(--color-marginal)',
                        }}>
                            {site.shearRisk === 'SEVERE' ? '⚠️ High Shear' : '⚡ Shear'}
                        </span>
                    )}
                </div>
            )}

            <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', marginBottom: 9, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {site.altitude > 0 && <span>⛰️ {site.altitude}ft</span>}
                {site.currentWindMph != null && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                        <Wind size={11} color="var(--color-sky)" />
                        {site.currentWindDir} {site.currentWindMph}
                        {site.currentGustMph > site.currentWindMph + 3 ? `G${site.currentGustMph}` : ''} mph
                    </span>
                )}
            </div>

            {outsideRadius && (
                <div style={{ fontSize: '0.72rem', color: 'var(--color-amber)', marginBottom: 9 }}>
                    📍 Outside your search radius
                </div>
            )}

            <div style={{ display: 'flex', gap: 6 }}>
                <button
                    onClick={(e) => { e.stopPropagation(); onOpenForecast(site); }}
                    style={{
                        flex: 1, padding: '7px 0',
                        background: 'var(--color-surface-3)', border: '1px solid var(--color-border-base)',
                        borderRadius: 8, color: 'var(--color-text-heading)', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer',
                    }}
                >
                    Forecast
                </button>
                <button
                    onClick={(e) => { e.stopPropagation(); onAskAi(site); }}
                    style={{
                        flex: 1, padding: '7px 0',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
                        background: 'var(--color-sky-gradient)',
                        border: 'none', borderRadius: 8, color: '#fff', fontSize: '0.75rem', fontWeight: 600, cursor: 'pointer',
                    }}
                >
                    <Sparkles size={11} /> Ask AI
                </button>
            </div>
        </div>
    );
}
