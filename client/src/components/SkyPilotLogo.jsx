import { memo, useId, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

const THERMAL_SPRING = { type: 'spring', stiffness: 320, damping: 16 };

/**
 * SkyPilot Paraglider Emblem
 * Precision vector SVG featuring a sculpted 5-cell elliptical paraglider canopy,
 * converging suspension lines, tucked pilot pod, golden-emerald thermal updraft arc,
 * and twin-peak alpine mountain ridge inside a twilight squircle medallion.
 *
 * Supports spring-physics hover choreography (`hovered` prop from a parent lockup or
 * direct pointer hover) and respects `prefers-reduced-motion`.
 */
const SkyPilotLogo = memo(function SkyPilotLogo({
    size = 32,
    animated = false,
    hovered = false,
    className = '',
}) {
    const rawId = useId();
    const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    const prefersReducedMotion = useReducedMotion();
    const [selfHovered, setSelfHovered] = useState(false);

    const isHovered = !prefersReducedMotion && (hovered || selfHovered);
    const shouldIdleFloat = !prefersReducedMotion && animated && !isHovered;

    const bgId = `sp-bg-${uid}`;
    const glowId = `sp-glow-${uid}`;
    const rimId = `sp-rim-${uid}`;
    const rimHoverId = `sp-rim-hi-${uid}`;
    const canopyId = `sp-canopy-${uid}`;
    const canopyHiId = `sp-canopy-hi-${uid}`;
    const thermalId = `sp-thermal-${uid}`;
    const mtnLId = `sp-mtn-l-${uid}`;
    const mtnRId = `sp-mtn-r-${uid}`;
    const clipId = `sp-clip-${uid}`;

    const wingAnimate = isHovered
        ? { y: -2.5, rotate: -7, scale: 1.06 }
        : shouldIdleFloat
            ? { y: [0, -1.2, 0], rotate: [-5.5, -2.5, -5.5], scale: 1 }
            : { y: 0, rotate: -5.5, scale: 1 };

    const wingTransition = isHovered
        ? THERMAL_SPRING
        : shouldIdleFloat
            ? { duration: 4.4, repeat: Infinity, ease: 'easeInOut' }
            : THERMAL_SPRING;

    const thermalAnimate = isHovered
        ? { y: -1.5, opacity: 1 }
        : { y: 0, opacity: 0.9 };

    return (
        <motion.svg
            width={size}
            height={size}
            viewBox="0 0 64 64"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className={`inline-block shrink-0 ${className}`}
            aria-hidden="true"
            onMouseEnter={() => setSelfHovered(true)}
            onMouseLeave={() => setSelfHovered(false)}
            animate={
                isHovered
                    ? { filter: 'drop-shadow(0 0 8px rgba(56, 189, 248, 0.42))' }
                    : { filter: 'drop-shadow(0 0 0px rgba(56, 189, 248, 0))' }
            }
            transition={{ duration: 0.22 }}
        >
            <defs>
                <linearGradient id={bgId} x1="8" y1="4" x2="56" y2="62" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#13244b" />
                    <stop offset="52%" stopColor="#0b142c" />
                    <stop offset="100%" stopColor="#070c1b" />
                </linearGradient>
                <radialGradient id={glowId} cx="50%" cy="34%" r="48%">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.34" />
                    <stop offset="55%" stopColor="#6366f1" stopOpacity="0.12" />
                    <stop offset="100%" stopColor="#070c1b" stopOpacity="0" />
                </radialGradient>
                <linearGradient id={rimId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.6" />
                    <stop offset="50%" stopColor="#6366f1" stopOpacity="0.32" />
                    <stop offset="100%" stopColor="#34d399" stopOpacity="0.4" />
                </linearGradient>
                <linearGradient id={rimHoverId} x1="4" y1="2" x2="60" y2="62" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#7dd3fc" stopOpacity="0.98" />
                    <stop offset="50%" stopColor="#38bdf8" stopOpacity="0.88" />
                    <stop offset="100%" stopColor="#34d399" stopOpacity="0.85" />
                </linearGradient>
                <linearGradient id={canopyId} x1="10" y1="16" x2="54" y2="28" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#22d3ee" />
                    <stop offset="48%" stopColor="#38bdf8" />
                    <stop offset="100%" stopColor="#6366f1" />
                </linearGradient>
                <linearGradient id={canopyHiId} x1="14" y1="13" x2="50" y2="22" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#e0f2fe" stopOpacity="0.72" />
                    <stop offset="55%" stopColor="#bae6fd" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#c7d2fe" stopOpacity="0.4" />
                </linearGradient>
                <linearGradient id={thermalId} x1="18" y1="53" x2="45" y2="30" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#fbbf24" />
                    <stop offset="55%" stopColor="#34d399" />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.85" />
                </linearGradient>
                <linearGradient id={mtnLId} x1="12" y1="42" x2="36" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#284276" />
                    <stop offset="100%" stopColor="#111e3a" />
                </linearGradient>
                <linearGradient id={mtnRId} x1="32" y1="44" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#1d335f" />
                    <stop offset="100%" stopColor="#0b1429" />
                </linearGradient>
                <clipPath id={clipId}>
                    <rect x="2" y="2" width="60" height="60" rx="16" />
                </clipPath>
            </defs>

            {/* Emblem Squircle Base */}
            <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${bgId})`} />

            <g clipPath={`url(#${clipId})`}>
                <rect x="2" y="2" width="60" height="60" fill={`url(#${glowId})`} />

                {/* Minimal Twin-Peak Alpine Mountain Ridge */}
                <path d="M-2 64 L18 42.5 L31 54 L45 45 L66 64 Z" fill={`url(#${mtnRId})`} />
                <path d="M-2 64 L18 42.5 L26.5 64 Z" fill={`url(#${mtnLId})`} />
                <path d="M18 42.5 L22.5 47.2 L19.2 47.6 L18 45.6 L14.5 47.8 Z" fill="#93c5fd" fillOpacity="0.34" />
                <path d="M45 45 L48.8 48.8 L45.6 48.6 L43.2 47.2 Z" fill="#7dd3fc" fillOpacity="0.24" />

                {/* Rising Golden-Emerald Thermal Updraft Arc (shimmers & lifts on hover) */}
                <motion.g animate={thermalAnimate} transition={THERMAL_SPRING}>
                    <path
                        d="M14 55 C20 47.5 34 49 41.5 41.5 C46 37 46 32.5 42.2 29.6"
                        stroke={`url(#${thermalId})`}
                        strokeWidth={isHovered ? 2.75 : 2.4}
                        strokeLinecap="round"
                        fill="none"
                    />
                    <path
                        d="M21 56.5 C26.5 51 35 51.5 40.5 46"
                        stroke={`url(#${thermalId})`}
                        strokeWidth="1.35"
                        strokeLinecap="round"
                        strokeOpacity={isHovered ? 0.85 : 0.58}
                        fill="none"
                    />
                    <circle cx="44.2" cy="36.2" r={isHovered ? 1.45 : 1.2} fill="#34d399" />
                    <circle cx="24.5" cy="49.2" r={isHovered ? 1.3 : 1.05} fill="#fbbf24" />
                </motion.g>

                {/* Sculpted 5-Cell Elliptical Paraglider Wing + Suspension Lines + Tucked Pilot Pod */}
                <motion.g
                    style={{ transformOrigin: '32px 25px' }}
                    animate={wingAnimate}
                    transition={wingTransition}
                >
                    <path
                        d="M12.5 23.2 L31.2 37.8 M20.5 20.6 L31.6 37.8 M32 19.6 L32 37.8 M43.5 20.6 L32.4 37.8 M51.5 23.2 L32.8 37.8"
                        stroke="#bae6fd"
                        strokeOpacity={isHovered ? 0.84 : 0.65}
                        strokeWidth="0.95"
                        strokeLinecap="round"
                    />
                    <path
                        d="M9.5 24.4 C13.5 14.2 23.2 10.6 32 10.6 C40.8 10.6 50.5 14.2 54.5 24.4 C50.4 21.8 46.6 21.2 43.2 21.8 C39.6 20.4 35.8 20 32 20.4 C28.2 20 24.4 20.4 20.8 21.8 C17.4 21.2 13.6 21.8 9.5 24.4 Z"
                        fill={`url(#${canopyId})`}
                    />
                    <path
                        d="M12.8 20.4 C17 13.8 24.6 11.4 32 11.4 C39.4 11.4 47 13.8 51.2 20.4 C46.8 16.4 39.6 14.2 32 14.2 C24.4 14.2 17.2 16.4 12.8 20.4 Z"
                        fill={`url(#${canopyHiId})`}
                    />
                    <path
                        d="M21.2 12.6 Q19.5 16.8 20.8 21.7 M28 11 Q27.2 15.6 27.6 20.4 M36 11 Q36.8 15.6 36.4 20.4 M42.8 12.6 Q44.5 16.8 43.2 21.7"
                        stroke="#0b142c"
                        strokeOpacity="0.34"
                        strokeWidth="1.05"
                        strokeLinecap="round"
                        fill="none"
                    />
                    <circle cx="33.4" cy="37.2" r="2.05" fill="#f2f6ff" />
                    <path
                        d="M28.2 40.3 C29.8 38.6 32.8 38.4 35.2 39.2 C36.2 39.6 36.2 40.9 34.8 41.3 C32.3 42.1 29.3 41.8 27.9 41.1 C27.4 40.9 27.7 40.7 28.2 40.3 Z"
                        fill="#cbd5e1"
                    />
                </motion.g>
            </g>

            {/* Crisp Outer Hairline Bezel — catches cobalt highlight on hover */}
            <rect
                x="2.5"
                y="2.5"
                width="59"
                height="59"
                rx="15.5"
                stroke={`url(#${isHovered ? rimHoverId : rimId})`}
                strokeWidth={isHovered ? 1.75 : 1.25}
            />
        </motion.svg>
    );
});

export default SkyPilotLogo;
