import { CheckCircle, XCircle, MinusCircle } from 'lucide-react';

export const RATING_COLOR = {
    GO: 'var(--color-go)',
    MARGINAL: 'var(--color-marginal)',
    NO_GO: 'var(--color-no-go)',
};

export const RATING_BG = {
    GO: 'var(--color-rating-go-bg)',
    MARGINAL: 'var(--color-rating-marginal-bg)',
    NO_GO: 'var(--color-rating-nogo-bg)',
};

export const RATING_BORDER = {
    GO: 'var(--color-rating-go-border)',
    MARGINAL: 'var(--color-rating-marginal-border)',
    NO_GO: 'var(--color-rating-nogo-border)',
};

export const RATING_ICON = {
    GO: <CheckCircle size={15} color="var(--color-go)" />,
    MARGINAL: <MinusCircle size={15} color="var(--color-marginal)" />,
    NO_GO: <XCircle size={15} color="var(--color-no-go)" />,
};

export function formatDayLabel(dateStr, index) {
    const date = new Date(dateStr + 'T12:00:00');
    const day = date.toLocaleDateString('en-US', { weekday: 'short' });
    const mon = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (index === 0) return { top: 'Today', bottom: mon };
    if (index === 1) return { top: 'Tomorrow', bottom: `${day}, ${mon}` };
    return { top: day, bottom: mon };
}

export function formatTime(isoTime) {
    if (!isoTime) return null;
    return new Date(isoTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}
