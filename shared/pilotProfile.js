/**
 * Single Source of Truth — Pilot Profile Schema, Labels & Prompt Helpers
 *
 * Shared by both `server/` and `client/` so Cloud BYOK prompts, Client WebAI
 * prompts, cache keys, and UI badges never drift out of sync.
 */

export const PROFILE_OPTIONS = {
    certification: [
        { value: 'student', label: 'Student', emoji: '🎓', desc: 'In training' },
        { value: 'p2', label: 'P2', emoji: '🪂', desc: 'Novice' },
        { value: 'p3', label: 'P3', emoji: '⛰️', desc: 'Intermediate' },
        { value: 'p4', label: 'P4', emoji: '🦅', desc: 'Advanced' },
        { value: 'comp', label: 'Comp', emoji: '🏆', desc: 'Competition' },
    ],
    flyingStyle: [
        { value: 'thermal', label: 'Thermalling', emoji: '☀️' },
        { value: 'ridge', label: 'Ridge Soaring', emoji: '🌊' },
        { value: 'xc', label: 'Cross Country', emoji: '🗺️' },
        { value: 'hike', label: 'Hike & Fly', emoji: '🥾' },
    ],
    wingType: [
        { value: 'a', label: 'Beginner (A)', emoji: '🟢' },
        { value: 'b', label: 'Intermediate (B)', emoji: '🟡' },
        { value: 'c', label: 'Advanced (C/D)', emoji: '🔴' },
    ],
    experience: [
        { value: 'lt50', label: '< 50hrs', emoji: '🌱' },
        { value: '50_200', label: '50–200hrs', emoji: '📈' },
        { value: '200_500', label: '200–500hrs', emoji: '💪' },
        { value: 'gt500', label: '500+hrs', emoji: '⚡' },
    ],
};

export const CERT_LABELS = {
    student: 'Student (in training)',
    p2: 'P2 (Novice)',
    p3: 'P3 (Intermediate)',
    p4: 'P4 (Advanced)',
    comp: 'Competition-level',
};

export const STYLE_LABELS = {
    thermal: 'Thermalling',
    ridge: 'Ridge Soaring',
    xc: 'Cross Country (XC)',
    hike: 'Hike & Fly',
};

export const WING_LABELS = {
    a: 'Beginner (A-class)',
    b: 'Intermediate (B-class)',
    c: 'Advanced (C/D-class)',
};

export const EXP_LABELS = {
    lt50: 'Under 50 hours',
    '50_200': '50–200 hours',
    '200_500': '200–500 hours',
    gt500: '500+ hours',
};

export function getDefaultProfile() {
    return { certification: '', flyingStyle: [], wingType: '', experience: '' };
}

export function isProfileComplete(profile) {
    if (!profile || typeof profile !== 'object') return false;
    const hasStyle = Array.isArray(profile.flyingStyle)
        ? profile.flyingStyle.length > 0
        : Boolean(profile.flyingStyle);
    return Boolean(profile.certification && hasStyle && profile.wingType && profile.experience);
}

export function normalizeFlyingStyle(flyingStyle) {
    if (Array.isArray(flyingStyle)) return flyingStyle.filter(Boolean);
    if (typeof flyingStyle === 'string' && flyingStyle.trim()) return [flyingStyle.trim()];
    return [];
}

/**
 * Compact display summary for UI chips, e.g.:
 * "P3 · Ridge Soaring · Intermediate (B) · 200–500hrs"
 */
export function formatProfileSummary(profile) {
    if (!isProfileComplete(profile)) return null;

    const cert = PROFILE_OPTIONS.certification.find((o) => o.value === profile.certification)?.label || profile.certification;
    const style = normalizeFlyingStyle(profile.flyingStyle)
        .map((s) => PROFILE_OPTIONS.flyingStyle.find((o) => o.value === s)?.label || s)
        .join(', ');
    const wing = PROFILE_OPTIONS.wingType.find((o) => o.value === profile.wingType)?.label || profile.wingType;
    const exp = PROFILE_OPTIONS.experience.find((o) => o.value === profile.experience)?.label || profile.experience;

    return `${cert} · ${style} · ${wing} · ${exp}`;
}

/**
 * Deterministic cache key fragment for a pilot profile.
 */
export function profileCacheKey(profile) {
    if (!profile || !profile.certification) return 'default';
    const styles = normalizeFlyingStyle(profile.flyingStyle).slice().sort().join('-');
    return `${profile.certification}_${styles}_${profile.wingType || ''}_${profile.experience || ''}`;
}

/**
 * Safety-calibrated threshold guidance by pilot certification level.
 */
export function getPilotThresholdGuidance(certification) {
    if (certification === 'student' || certification === 'p2') {
        return 'Apply CONSERVATIVE thresholds. Rate MARGINAL when winds exceed 10 mph, NO_GO when winds exceed 13 mph or gusts exceed 15 mph. Populate safetyNotes with beginner-specific warnings about rotor, thermal triggers, and supervised launch conditions.';
    }
    if (certification === 'p4' || certification === 'comp') {
        return 'Apply EXPERIENCED thresholds. Include XC route potential, thermal cycle quality, optimal launch timing, and advanced atmospheric notes (convergence, rotors, wave lift).';
    }
    return 'Apply STANDARD thresholds. Provide nuanced analysis and identify good learning windows.';
}

/**
 * Human-readable pilot profile label for compact on-device WebAI prompts.
 */
export function formatCompactPilotLabel(profile) {
    if (!profile || !profile.certification) return 'P3 (Intermediate), Wing: Intermediate (B-class)';
    const cert = CERT_LABELS[profile.certification] || profile.certification;
    const wing = WING_LABELS[profile.wingType] || profile.wingType || 'Intermediate (B-class)';
    const styles = normalizeFlyingStyle(profile.flyingStyle)
        .map((s) => STYLE_LABELS[s] || s)
        .join(', ');
    return `${cert}, Wing: ${wing}${styles ? `, Style: ${styles}` : ''}`;
}

/**
 * Full prompt guidance block for LLM system/user prompts.
 */
export function buildPilotProfilePromptBlock(profile) {
    if (!profile || !profile.certification) return '';

    const cert = CERT_LABELS[profile.certification] || profile.certification;
    const styles = normalizeFlyingStyle(profile.flyingStyle)
        .map((s) => STYLE_LABELS[s] || s)
        .join(', ') || 'General';
    const wing = WING_LABELS[profile.wingType] || profile.wingType || 'Unspecified';
    const exp = EXP_LABELS[profile.experience] || profile.experience || 'Unspecified';
    const thresholdGuidance = getPilotThresholdGuidance(profile.certification);

    return `

PILOT PROFILE (calibrate your GO/MARGINAL/NO_GO thresholds, tone, and safetyNotes for this pilot):
- Certification: ${cert}
- Primary Flying Style: ${styles}
- Wing Type: ${wing}
- Experience: ${exp}
- Analysis Guidance: ${thresholdGuidance}`;
}

/**
 * Format a site's windDirections map ({ N: 0, W: 2, SW: 1, ... }) into ONLY workable
 * launch directions (score >= 1). NEVER include score === 0 (unworkable / lee-side rotor).
 */
export function formatSupportedWindDirections(windDirections) {
    if (!windDirections || typeof windDirections !== 'object') return 'Unknown';
    const supported = Object.entries(windDirections)
        .filter(([, score]) => parseInt(score, 10) >= 1)
        .map(([dir, score]) => `${dir} (${String(score) === '2' ? 'ideal' : 'marginal'})`);
    return supported.length > 0 ? supported.join(', ') : 'Unknown';
}
