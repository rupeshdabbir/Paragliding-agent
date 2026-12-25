import { Sparkles } from 'lucide-react';
import { RATING_COLOR, RATING_BG, RATING_BORDER, RATING_ICON, formatDayLabel } from './forecastConstants.jsx';

export default function WeekHeatmap({ days, onDayClick, aiVerdicts = {} }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                {days.slice(0, 7).map((day, i) => {
                    const label = formatDayLabel(day.date, i);
                    const aiV = aiVerdicts[day.date];
                    const aiPowered = aiV && !aiV._fallback;
                    const displayRating = aiPowered ? aiV.rating : day.dayRating;
                    const color = RATING_COLOR[displayRating] || RATING_COLOR.NO_GO;

                    return (
                        <button key={day.date} onClick={() => onDayClick(i)} style={{
                            flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5,
                            padding: '10px 4px', borderRadius: 12,
                            background: RATING_BG[displayRating] || 'var(--color-surface-3)',
                            border: `1px solid ${RATING_BORDER[displayRating] || 'var(--color-border-subtle)'}`,
                            cursor: 'pointer', transition: 'all 0.2s ease',
                            boxShadow: `0 2px 12px ${color}22`,
                        }}>
                            <div style={{ fontSize: '0.6rem', fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                {label.top.slice(0, 3)}
                            </div>
                            <div style={{ width: 10, height: 10, borderRadius: '50%', background: color, boxShadow: `0 0 8px ${color}` }} />
                            <div style={{ fontSize: '0.62rem', color: 'var(--color-text-dim)' }}>
                                {day.avgWindMph}mph
                            </div>
                        </button>
                    );
                })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {days.map((day, i) => {
                    const label = formatDayLabel(day.date, i);
                    const aiV = aiVerdicts[day.date];
                    const aiPowered = aiV && !aiV._fallback;
                    const displayRating = aiPowered ? aiV.rating : day.dayRating;
                    const color = RATING_COLOR[displayRating] || RATING_COLOR.NO_GO;
                    const pct = Math.round((day.flyableDaylightHours / Math.max(day.totalDaylightHours, 1)) * 100);

                    return (
                        <button key={day.date} onClick={() => onDayClick(i)} style={{
                            background: 'var(--color-glass-subtle-bg)', borderRadius: 12,
                            border: '1px solid var(--color-border-subtle)',
                            padding: '11px 14px', cursor: 'pointer',
                            display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left',
                            transition: 'all 0.2s ease', color: 'inherit', width: '100%',
                        }}>
                            <div style={{ width: 66, flexShrink: 0 }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--color-text-heading)' }}>{label.top}</div>
                                <div style={{ fontSize: '0.65rem', color: 'var(--color-text-dim)' }}>{label.bottom}</div>
                            </div>

                            <div style={{ flexShrink: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                                {RATING_ICON[displayRating]}
                                {aiPowered && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, background: 'var(--color-sky-dim)', border: '1px solid rgba(0,200,255,0.2)', borderRadius: 100, padding: '1px 4px', fontSize: '0.52rem', fontWeight: 700, color: 'var(--color-sky)' }}>
                                        <Sparkles size={6} /> AI
                                    </span>
                                )}
                            </div>

                            <div style={{ flex: 1 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                                    <span style={{ fontSize: '0.72rem', color, fontWeight: 600 }}>
                                        {aiPowered && aiV.siteModeLabel ? aiV.siteModeLabel : (displayRating === 'GO' ? 'Good flying' : displayRating === 'MARGINAL' ? 'Marginal' : 'Not flyable')}
                                    </span>
                                    {aiPowered && aiV.bestWindow ? (
                                        <span style={{ fontSize: '0.67rem', color: 'var(--color-go)', fontWeight: 600 }}>🕐 {aiV.bestWindow}</span>
                                    ) : (
                                        <span style={{ fontSize: '0.67rem', color: 'var(--color-text-dim)' }}>{pct}%</span>
                                    )}
                                </div>
                                <div style={{ height: 4, background: 'var(--color-border-subtle)', borderRadius: 100, overflow: 'hidden' }}>
                                    <div style={{ height: '100%', width: `${pct}%`, background: color, borderRadius: 100, transition: 'width 0.8s ease' }} />
                                </div>
                            </div>

                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--color-text-heading)' }}>{day.avgWindMph}</div>
                                <div style={{ fontSize: '0.6rem', color: 'var(--color-text-faint)' }}>mph</div>
                            </div>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
