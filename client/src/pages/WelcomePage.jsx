import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
    ArrowRight,
    LayoutDashboard,
    Mic,
    Layers,
    Activity,
    Radio,
    Sparkles,
} from 'lucide-react';
import SkyPilotLogo from '../components/SkyPilotLogo.jsx';

const TRUST_PILLARS = [
    {
        icon: Layers,
        title: 'Multi-Model Consensus',
        metric: 'HRRR · ECMWF · GFS · ICON',
        description:
            'Side-by-side wind & gust spread across 3 km HRRR, 9 km ECMWF IFS, 13 km GFS, and ICON so you spot model disagreement before driving to launch.',
    },
    {
        icon: Activity,
        title: '9-Level Windgram & Emagram',
        metric: '1000–700 hPa · BLH · LCL',
        description:
            'Interactive vertical shear, thermal potential ramp, mixing top, and live sounding curves synchronized to every hour on the Windy-grade Meteogram.',
    },
    {
        icon: Radio,
        title: 'Live NOAA METAR Reality',
        metric: '5-Min Airport Ground Truth',
        description:
            'Real-time airport wind observations converted to canonical mph and compared directly against your forecast model for instant reality checks.',
    },
];

const SPARK_BARS = [
    { h: '9a', w: 8, g: 10, st: 'go' },
    { h: '11a', w: 10, g: 13, st: 'go' },
    { h: '12p', w: 11, g: 14, st: 'go' },
    { h: '1p', w: 12, g: 15, st: 'go' },
    { h: '2p', w: 13, g: 16, st: 'go' },
    { h: '3p', w: 15, g: 20, st: 'marg' },
    { h: '4p', w: 17, g: 24, st: 'nogo' },
];

/**
 * SkyPilot v12 Editorial Welcome Page (`/welcome`)
 * Asymmetric hero + live mini-instrument preview card + 3-column Trust Strip.
 */
export default function WelcomePage() {
    const navigate = useNavigate();

    return (
        <div
            className="min-h-screen w-full pt-24 pb-16 px-2 sm:px-5"
            style={{ background: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
        >
            <div className="max-w-[1400px] mx-auto space-y-12">
                {/* Asymmetric 12-Col Hero */}
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
                    <motion.div
                        initial={{ opacity: 0, y: 12 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
                        className="lg:col-span-7 space-y-5"
                    >
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold badge-accent">
                            <Sparkles size={12} />
                            <span>2,366 Launches · Meteogram + Windgram + Emagram + AI</span>
                        </div>

                        <h1 className="text-4xl sm:text-5xl lg:text-[56px] font-semibold font-display leading-[1.06]">
                            Flight decisions,
                            <br />
                            not weather spreadsheets.
                        </h1>

                        <p
                            className="text-base sm:text-[17px] leading-relaxed max-w-xl"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            Instant pilot-calibrated AI briefs at the top of every launch, backed by multi-day Windy-style Meteograms, 9-level Windgrams &amp; Emagrams, live NOAA METAR ground truth, and a hands-free SkyPilot Voice Co-Pilot.
                        </p>

                        <div className="flex flex-wrap items-center gap-3 pt-1">
                            <button
                                type="button"
                                onClick={() => navigate('/')}
                                className="press inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold"
                                style={{
                                    background: 'var(--accent-solid)',
                                    color: '#ffffff',
                                }}
                            >
                                <span>Open Live Map</span>
                                <ArrowRight size={15} />
                            </button>

                            <button
                                type="button"
                                onClick={() => navigate('/dashboard')}
                                className="press sp-card inline-flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <LayoutDashboard size={15} style={{ color: 'var(--accent)' }} />
                                <span>View Morning Dashboard</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => navigate('/chat?mode=voice')}
                                className="press sp-elevated inline-flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-semibold"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                <Mic size={15} style={{ color: 'var(--go)' }} />
                                <span>Try Voice Co-Pilot</span>
                            </button>
                        </div>
                    </motion.div>

                    {/* Live Mini-Instrument Preview Card */}
                    <motion.div
                        initial={{ opacity: 0, y: 16 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                        className="lg:col-span-5"
                    >
                        <div className="ai-hero-card rounded-2xl p-5 sm:p-6 space-y-4">
                            {/* Top Brief Header */}
                            <div className="flex items-start justify-between gap-3">
                                <div className="space-y-1">
                                    <div className="flex items-center gap-2 text-[11px]">
                                        <span className="badge-accent px-2 py-0.5 rounded-full font-semibold">
                                            ✦ AI BRIEF
                                        </span>
                                        <span className="badge-go px-2 py-0.5 rounded-full font-semibold font-mono-tab">
                                            GO · 11 AM–2 PM
                                        </span>
                                    </div>
                                    <div className="text-lg font-semibold font-display pt-0.5">
                                        Ed Levin 300ft · Milpitas
                                    </div>
                                    <div className="text-xs font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                                        4/4 Models Agree · P3 EN-B · Faces S, SW, W
                                    </div>
                                </div>
                                <SkyPilotLogo size={42} animated />
                            </div>

                            {/* Mini Meteogram Sparkline */}
                            <div
                                className="sp-card rounded-xl p-3.5 space-y-2.5"
                            >
                                <div className="flex items-center justify-between text-[11px] font-mono-tab">
                                    <span style={{ color: 'var(--text-muted)' }}>HRRR 3km · Wind / Gust (mph)</span>
                                    <span style={{ color: 'var(--go)' }}>● KSJC 10 G 13 mph</span>
                                </div>

                                <div className="grid grid-cols-7 gap-2 items-end pt-2">
                                    {SPARK_BARS.map((bar) => {
                                        const barColor =
                                            bar.st === 'go'
                                                ? 'var(--go-solid)'
                                                : bar.st === 'marg'
                                                    ? 'var(--marg-solid)'
                                                    : 'var(--nogo-solid)';
                                        const pct = Math.min(100, Math.round((bar.w / 20) * 100));
                                        return (
                                            <div key={bar.h} className="flex flex-col items-center gap-1">
                                                <span className="text-[10px] font-mono-tab" style={{ color: 'var(--text-muted)' }}>
                                                    {bar.w}
                                                </span>
                                                <div className="w-full h-14 flex items-end">
                                                    <div
                                                        className="w-full rounded-t-md"
                                                        style={{
                                                            height: `${Math.max(20, pct)}%`,
                                                            background: barColor,
                                                            opacity: 0.92,
                                                        }}
                                                    />
                                                </div>
                                                <span className="text-[10px] font-mono-tab" style={{ color: 'var(--text-secondary)' }}>
                                                    {bar.h}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Telemetry Strip */}
                            <div className="grid grid-cols-3 gap-2 font-mono-tab text-center">
                                <div className="sp-elevated rounded-xl py-2 px-2">
                                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Wind Axis</div>
                                    <div className="text-xs font-semibold mt-0.5">WSW 248°</div>
                                </div>
                                <div className="sp-elevated rounded-xl py-2 px-2">
                                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Cloudbase</div>
                                    <div className="text-xs font-semibold mt-0.5">4,200 ft</div>
                                </div>
                                <div className="sp-elevated rounded-xl py-2 px-2">
                                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Mixing Top</div>
                                    <div className="text-xs font-semibold mt-0.5" style={{ color: 'var(--marg)' }}>4,850 ft</div>
                                </div>
                            </div>
                        </div>
                    </motion.div>
                </section>

                {/* 3-Column Trust Strip */}
                <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {TRUST_PILLARS.map((pillar, idx) => {
                        const Icon = pillar.icon;
                        return (
                            <motion.div
                                key={pillar.title}
                                initial={{ opacity: 0, y: 12 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.36, delay: 0.12 + idx * 0.06 }}
                                className="sp-card sp-card-hover rounded-2xl p-5 space-y-2.5"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <div
                                        className="w-9 h-9 rounded-xl flex items-center justify-center badge-accent"
                                    >
                                        <Icon size={17} />
                                    </div>
                                    <span
                                        className="text-[11px] font-mono-tab px-2 py-0.5 rounded-md sp-elevated"
                                        style={{ color: 'var(--text-secondary)' }}
                                    >
                                        {pillar.metric}
                                    </span>
                                </div>
                                <h2 className="text-base font-semibold font-display">{pillar.title}</h2>
                                <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                    {pillar.description}
                                </p>
                            </motion.div>
                        );
                    })}
                </section>
            </div>
        </div>
    );
}
