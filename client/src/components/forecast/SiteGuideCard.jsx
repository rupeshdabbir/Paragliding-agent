import { useState } from 'react';
import { Radio, ShieldAlert, Compass, ChevronDown, ChevronUp, ExternalLink, Award, Footprints, Car, Mountain } from 'lucide-react';

const CERT_RANK = { p1: 1, p2: 2, p3: 3, p4: 4, p5: 5 };

function parsePilotCertRank() {
    try {
        const raw = localStorage.getItem('skypilot_pilot_profile');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const key = String(parsed?.certLevel || parsed?.rating || '').toLowerCase().trim();
        return CERT_RANK[key] || null;
    } catch {
        return null;
    }
}

const ACCESS_LABEL = {
    road: { label: 'Road access', Icon: Car },
    '4wd': { label: '4WD access', Icon: Car },
    hike: { label: 'Hike-up', Icon: Footprints },
    lift: { label: 'Lift / Gondola', Icon: Mountain },
};

/**
 * Displays deterministic KMZ site metadata (radio freqs, access, top-landing, XC record, club link),
 * Phase 2 AI-structured safety alerts (min skill rating mismatch, hazards, airspace, wind nuances),
 * and an expandable cleaned Local Pilot Guide.
 */
export default function SiteGuideCard({ site, siteGuide }) {
    const [expanded, setExpanded] = useState(false);

    if (!site && !siteGuide) return null;

    const radioFreqs = site?.radioFreqs || [];
    const accessInfo = site?.accessType ? ACCESS_LABEL[site.accessType] : null;
    const hasTopLanding = site?.topLanding === true;
    const noTopLanding = site?.topLanding === false;
    const siteRecordKm = site?.siteRecordKm;
    const clubUrl = site?.clubUrl;

    const minRating = siteGuide?.minRating || null;
    const hazards = siteGuide?.hazards || [];
    const airspace = siteGuide?.airspace || [];
    const windNuances = siteGuide?.windNuances || null;
    const bestSeasons = siteGuide?.bestSeasons || [];
    const rawNotes = siteGuide?.rawNotes || '';

    const hasAnyQuickFact =
        radioFreqs.length > 0 ||
        Boolean(accessInfo) ||
        hasTopLanding ||
        noTopLanding ||
        siteRecordKm != null ||
        Boolean(clubUrl) ||
        Boolean(minRating);
    const hasStructuredSafety = hazards.length > 0 || airspace.length > 0 || Boolean(windNuances);
    const hasExpandableNotes = rawNotes.length > 80;

    if (!hasAnyQuickFact && !hasStructuredSafety && !hasExpandableNotes) {
        return null;
    }

    const pilotRank = parsePilotCertRank();
    const minRank = minRating ? CERT_RANK[minRating.toLowerCase()] : null;
    const ratingTooHigh = Boolean(pilotRank && minRank && pilotRank < minRank);

    const pillStyle = {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 5,
        fontSize: '0.68rem',
        fontWeight: 600,
        padding: '3px 8px',
        borderRadius: 999,
        background: 'var(--color-surface-3)',
        border: '1px solid var(--color-border-subtle)',
        color: 'var(--color-text-secondary)',
    };

    return (
        <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 14,
            background: 'var(--color-surface-2)',
            border: `1px solid ${ratingTooHigh || hazards.length > 0 ? 'var(--color-rating-marginal-border)' : 'var(--color-border-subtle)'}`,
        }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-text-dim)' }}>
                    Local Site Dossier & Safety Beta
                </div>
                {site?.lastUpdated && (
                    <span style={{ fontSize: '0.64rem', color: 'var(--color-text-dim)' }}>
                        Updated {site.lastUpdated}
                    </span>
                )}
            </div>

            {/* Skill Rating Mismatch Warning (Phase 2) */}
            {ratingTooHigh && (
                <div style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '8px 10px', borderRadius: 10,
                    background: 'var(--color-rating-nogo-bg)',
                    border: '1px solid var(--color-rating-nogo-border)',
                    color: 'var(--color-no-go)', fontSize: '0.74rem', fontWeight: 700,
                }}>
                    <ShieldAlert size={14} style={{ flexShrink: 0 }} />
                    Site notes recommend minimum {minRating} skill rating — review local rules with a club mentor before launching.
                </div>
            )}

            {/* Quick Pilot Metadata Pills (Phase 1 Deterministic) */}
            {hasAnyQuickFact && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {minRating && (
                        <span style={{
                            ...pillStyle,
                            background: ratingTooHigh ? 'var(--color-rating-nogo-bg)' : 'var(--color-sky-dim)',
                            borderColor: ratingTooHigh ? 'var(--color-rating-nogo-border)' : 'var(--color-border-glow)',
                            color: ratingTooHigh ? 'var(--color-no-go)' : 'var(--color-sky)',
                        }}>
                            Min {minRating}
                        </span>
                    )}
                    {radioFreqs.map((freq) => (
                        <span key={freq} style={{ ...pillStyle, color: 'var(--color-sky)', borderColor: 'var(--color-border-glow)' }}>
                            <Radio size={11} />
                            {freq}
                        </span>
                    ))}
                    {accessInfo && (
                        <span style={pillStyle}>
                            <accessInfo.Icon size={11} />
                            {accessInfo.label}
                        </span>
                    )}
                    {hasTopLanding && (
                        <span style={{ ...pillStyle, color: 'var(--color-go)', background: 'var(--color-rating-go-bg)', borderColor: 'var(--color-rating-go-border)' }}>
                            Top-landable
                        </span>
                    )}
                    {noTopLanding && (
                        <span style={{ ...pillStyle, color: 'var(--color-marginal)', background: 'var(--color-rating-marginal-bg)', borderColor: 'var(--color-rating-marginal-border)' }}>
                            No top-landing
                        </span>
                    )}
                    {siteRecordKm != null && siteRecordKm > 0 && (
                        <span style={pillStyle}>
                            <Award size={11} />
                            {siteRecordKm} km record
                        </span>
                    )}
                    {bestSeasons.length > 0 && (
                        <span style={pillStyle}>
                            Seasons: {bestSeasons.map((s) => s[0].toUpperCase() + s.slice(1)).join(', ')}
                        </span>
                    )}
                    {clubUrl && (
                        <a
                            href={clubUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ ...pillStyle, textDecoration: 'none', color: 'var(--color-sky)' }}
                        >
                            Club Guide <ExternalLink size={10} />
                        </a>
                    )}
                </div>
            )}

            {/* Phase 2 Structured Hazards & Airspace */}
            {hazards.length > 0 && (
                <div style={{
                    padding: '8px 10px', borderRadius: 10,
                    background: 'var(--color-rating-marginal-bg)',
                    border: '1px solid var(--color-rating-marginal-border)',
                }}>
                    <div style={{ fontSize: '0.67rem', fontWeight: 700, color: 'var(--color-marginal)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <ShieldAlert size={12} /> Local Hazards
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 16, fontSize: '0.72rem', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                        {hazards.map((h, i) => <li key={i}>{h}</li>)}
                    </ul>
                </div>
            )}

            {airspace.length > 0 && (
                <div style={{
                    padding: '8px 10px', borderRadius: 10,
                    background: 'var(--color-surface-3)',
                    border: '1px solid var(--color-border-base)',
                }}>
                    <div style={{ fontSize: '0.67rem', fontWeight: 700, color: 'var(--color-sky)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
                        <Compass size={12} /> Airspace Notes
                    </div>
                    <ul style={{ margin: 0, paddingLeft: 16, fontSize: '0.72rem', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                        {airspace.map((a, i) => <li key={i}>{a}</li>)}
                    </ul>
                </div>
            )}

            {windNuances && (
                <div style={{ fontSize: '0.72rem', color: 'var(--color-text-secondary)', lineHeight: 1.45 }}>
                    <strong style={{ color: 'var(--color-text-heading)' }}>Wind nuances: </strong>
                    {windNuances}
                </div>
            )}

            {/* Expandable Full Cleaned Pilot Notes (Phase 1) */}
            {hasExpandableNotes && (
                <div>
                    <button
                        type="button"
                        onClick={() => setExpanded((v) => !v)}
                        style={{
                            background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                            display: 'inline-flex', alignItems: 'center', gap: 5,
                            fontSize: '0.72rem', fontWeight: 600, color: 'var(--color-sky)',
                        }}
                    >
                        {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                        {expanded ? 'Hide local pilot guide' : 'Read full local pilot guide'}
                    </button>
                    {expanded && (
                        <div style={{
                            marginTop: 8, padding: '10px 12px', borderRadius: 10,
                            background: 'var(--color-surface-3)', border: '1px solid var(--color-border-subtle)',
                            fontSize: '0.73rem', color: 'var(--color-text-secondary)', lineHeight: 1.55,
                            whiteSpace: 'pre-wrap', maxHeight: 260, overflowY: 'auto',
                        }}>
                            {rawNotes}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
