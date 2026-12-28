import { motion } from 'motion/react';

const SIZE_MAP = {
    xs: 30,
    sm: 48,
    md: 88,
    lg: 116,
};

/**
 * SkyPilot v12 Bespoke Paraglider Loading Medallion
 * Renders the seamless looping `/skypilot-loading.gif` inside a crisp circular
 * bordered aviation frame with Framer Motion entrance.
 */
export default function SkyPilotLoader({
    size = 'md',
    label = 'Reading the sky…',
    sublabel = '',
    compact = false,
    className = '',
}) {
    const px = typeof size === 'number' ? size : SIZE_MAP[size] || SIZE_MAP.md;

    if (compact) {
        return (
            <motion.div
                initial={{ opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                role="status"
                aria-live="polite"
                className={`inline-flex items-center ${px <= 34 ? 'gap-2' : 'gap-3'} ${className}`}
            >
                <div
                    className="rounded-full overflow-hidden shrink-0"
                    style={{
                        width: px,
                        height: px,
                        border: '1.5px solid var(--accent-border)',
                        boxShadow: 'var(--shadow-card)',
                        background: '#0e1526',
                    }}
                >
                    <img
                        src="/skypilot-loading.gif"
                        alt="Paraglider soaring through thermals"
                        width={px}
                        height={px}
                        className="w-full h-full object-cover block"
                    />
                </div>
                {(label || sublabel) && (
                    <div className="min-w-0 text-left">
                        {label && (
                            <div
                                className="text-xs sm:text-sm font-semibold font-display leading-snug"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {label}
                            </div>
                        )}
                        {sublabel && (
                            <div
                                className="text-[11.5px] mt-0.5 leading-snug"
                                style={{ color: 'var(--text-secondary)' }}
                            >
                                {sublabel}
                            </div>
                        )}
                    </div>
                )}
            </motion.div>
        );
    }

    return (
        <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            role="status"
            aria-live="polite"
            className={`flex flex-col items-center justify-center text-center gap-3 ${className}`}
        >
            <div
                className="rounded-full overflow-hidden shrink-0"
                style={{
                    width: px,
                    height: px,
                    border: '1.5px solid var(--accent-border)',
                    boxShadow: 'var(--shadow-float)',
                    background: '#0e1526',
                }}
            >
                <img
                    src="/skypilot-loading.gif"
                    alt="Paraglider soaring through thermals"
                    width={px}
                    height={px}
                    className="w-full h-full object-cover block"
                />
            </div>

            {(label || sublabel) && (
                <div className="space-y-0.5 max-w-xs">
                    {label && (
                        <div
                            className="text-sm font-semibold font-display"
                            style={{ color: 'var(--text-primary)' }}
                        >
                            {label}
                        </div>
                    )}
                    {sublabel && (
                        <div
                            className="text-xs leading-relaxed"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            {sublabel}
                        </div>
                    )}
                </div>
            )}
        </motion.div>
    );
}
