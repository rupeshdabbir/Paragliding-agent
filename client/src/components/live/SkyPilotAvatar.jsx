import { useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext.jsx';

/**
 * SkyPilot "Muse" Reactive Live Avatar
 *
 * A 60 FPS high-DPI generative liquid-glass flight companion driven directly by
 * real-time Web Audio FFT bands (`audioMetricsRef`) — zero React re-renders per frame.
 *
 * States:
 *  - idle:         calm deep-sky breathing aura + natural companion eye blink
 *  - connecting:   shimmering compass radar sweep
 *  - listening:    attentive cyan ripples responding to pilot microphone amplitude
 *  - thinking:     amber-cyan thermal vortex rings while executing SkyPilot weather tools
 *  - speaking:     multi-band iridescent liquid bloom synced syllable-by-syllable to Gemini's voice
 *  - reconnecting: gentle amber pulse
 *  - error:        muted rose ring
 */
export default function SkyPilotAvatar({
    status = 'idle',
    muted = false,
    audioMetricsRef,
    size = 224,
    onClick = null,
}) {
    const { theme } = useTheme();
    const canvasRef = useRef(null);
    const stateRef = useRef({ status, muted, theme });

    useEffect(() => {
        stateRef.current = { status, muted, theme };
    }, [status, muted, theme]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
        ctx.scale(dpr, dpr);

        let rafId = null;
        let t = 0;
        let nextBlinkAt = 2.6 + Math.random() * 2.5;
        let blinkPhase = 0; // 0 = open, 1 = closed
        let smoothEnergy = 0;
        let smoothMic = 0;

        // Ambient wind streamline particles orbiting the sphere
        const particles = Array.from({ length: 18 }, (_, i) => ({
            angle: (i / 18) * Math.PI * 2,
            radiusOffset: 0.72 + (i % 5) * 0.08,
            speed: (0.18 + (i % 4) * 0.09) * (i % 2 === 0 ? 1 : -0.85),
            size: 1.2 + (i % 3) * 0.75,
            alpha: 0.25 + (i % 4) * 0.14,
        }));

        const drawHarmonicBlob = (cx, cy, baseR, phase, amp, freqA, freqB, fillStyle, globalAlpha = 1) => {
            ctx.save();
            ctx.globalAlpha = globalAlpha;
            ctx.beginPath();
            const steps = 84;
            for (let i = 0; i <= steps; i++) {
                const theta = (i / steps) * Math.PI * 2;
                const w1 = Math.sin(theta * freqA + phase) * amp;
                const w2 = Math.cos(theta * freqB - phase * 1.35) * (amp * 0.58);
                const w3 = Math.sin(theta * (freqA + 2) + phase * 0.7) * (amp * 0.3);
                const r = baseR + w1 + w2 + w3;
                const x = cx + Math.cos(theta) * r;
                const y = cy + Math.sin(theta) * r;
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.fillStyle = fillStyle;
            ctx.fill();
            ctx.restore();
        };

        const render = () => {
            const { status: st, muted: isMuted, theme: curTheme } = stateRef.current;
            const isLight = curTheme === 'light';
            const metrics = audioMetricsRef?.current || { micLevel: 0, agentLevel: 0, bands: [0, 0, 0, 0, 0] };

            const dt = reducedMotion ? 0.006 : 0.016;
            t += dt;

            // Smooth acoustic energy
            const rawAgent = st === 'speaking' ? Math.max(metrics.agentLevel, 0.22 + 0.12 * Math.sin(t * 7.5)) : metrics.agentLevel;
            const rawMic = (st === 'listening' && !isMuted) ? metrics.micLevel : 0;
            smoothEnergy = smoothEnergy * 0.8 + rawAgent * 0.2;
            smoothMic = smoothMic * 0.78 + rawMic * 0.22;

            const bands = metrics.bands || [0, 0, 0, 0, 0];
            const bass = bands[0] || smoothEnergy * 0.8;
            const mid = bands[2] || smoothEnergy * 0.9;
            const high = bands[4] || smoothEnergy * 0.6;

            // Natural blink scheduler
            if (t >= nextBlinkAt) {
                const progress = (t - nextBlinkAt) / 0.18;
                if (progress < 0.5) blinkPhase = progress * 2;
                else if (progress < 1) blinkPhase = (1 - progress) * 2;
                else {
                    blinkPhase = 0;
                    nextBlinkAt = t + 2.8 + Math.random() * 3.4;
                }
            }

            ctx.clearRect(0, 0, size, size);
            const cx = size / 2;
            const cy = size / 2;
            const coreR = size * 0.285;

            // State-specific color palettes
            let pPrimary = '#00c8ff';
            let pSecondary = '#2563eb';
            let pAccent = '#38bdf8';
            let pHalo = 'rgba(0, 200, 255, 0.28)';

            if (st === 'thinking') {
                pPrimary = '#38bdf8';
                pSecondary = '#f59e0b';
                pAccent = '#fbbf24';
                pHalo = 'rgba(245, 158, 11, 0.28)';
            } else if (st === 'speaking') {
                pPrimary = '#00e0ff';
                pSecondary = '#6366f1';
                pAccent = '#22c55e';
                pHalo = 'rgba(0, 224, 255, 0.36)';
            } else if (st === 'listening') {
                pPrimary = isMuted ? '#64748b' : '#00c8ff';
                pSecondary = isMuted ? '#475569' : '#0284c7';
                pAccent = isMuted ? '#94a3b8' : '#22d3ee';
                pHalo = isMuted ? 'rgba(100, 116, 139, 0.2)' : 'rgba(0, 200, 255, 0.30)';
            } else if (st === 'error') {
                pPrimary = '#ef4444';
                pSecondary = '#b91c1c';
                pAccent = '#f87171';
                pHalo = 'rgba(239, 68, 68, 0.25)';
            } else if (st === 'connecting' || st === 'reconnecting') {
                pPrimary = '#00c8ff';
                pSecondary = '#7c3aed';
                pAccent = '#38bdf8';
                pHalo = 'rgba(124, 58, 237, 0.26)';
            }

            // 1. Deep atmospheric bloom backdrop
            const breathe = Math.sin(t * 1.9) * 3.5;
            const energyLift = (smoothEnergy * 14) + (smoothMic * 10);
            const haloGrad = ctx.createRadialGradient(cx, cy, coreR * 0.45, cx, cy, size * 0.49);
            haloGrad.addColorStop(0, pHalo);
            haloGrad.addColorStop(0.55, isLight ? 'rgba(0, 140, 220, 0.08)' : 'rgba(0, 200, 255, 0.07)');
            haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = haloGrad;
            ctx.beginPath();
            ctx.arc(cx, cy, size * 0.49, 0, Math.PI * 2);
            ctx.fill();

            // 2. Outer segmented compass / acoustic telemetry ring
            ctx.save();
            const ringR = coreR * 1.42 + smoothMic * 9 + smoothEnergy * 8;
            ctx.strokeStyle = isLight ? 'rgba(15, 70, 130, 0.14)' : 'rgba(0, 200, 255, 0.16)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
            ctx.stroke();

            // Rotating radar / thermal sweep arc on connecting or thinking
            if (st === 'connecting' || st === 'reconnecting' || st === 'thinking') {
                ctx.strokeStyle = pPrimary;
                ctx.lineWidth = 2;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(cx, cy, ringR, t * 2.4, t * 2.4 + Math.PI * 0.65);
                ctx.stroke();
            }

            // Acoustic pulse wave when user or agent is active
            if (smoothMic > 0.05 || smoothEnergy > 0.08) {
                const waveStrength = Math.max(smoothMic, smoothEnergy);
                ctx.strokeStyle = st === 'speaking' ? pAccent : pPrimary;
                ctx.globalAlpha = Math.min(0.55, waveStrength * 0.75);
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(cx, cy, ringR + 5 + waveStrength * 12, 0, Math.PI * 2);
                ctx.stroke();
            }
            ctx.restore();

            // 3. Drifting aerodynamic wind particles
            const particleSpeedMult = st === 'thinking' ? 2.6 : st === 'speaking' ? 1.8 + smoothEnergy * 2.2 : 1;
            for (const p of particles) {
                p.angle += p.speed * dt * particleSpeedMult;
                const pr = (size * 0.47) * p.radiusOffset + Math.sin(t * 2 + p.angle * 3) * 3;
                const px = cx + Math.cos(p.angle) * pr;
                const py = cy + Math.sin(p.angle) * pr;
                ctx.save();
                ctx.globalAlpha = p.alpha * (st === 'idle' ? 0.55 : 0.95);
                ctx.fillStyle = st === 'thinking' ? pAccent : pPrimary;
                ctx.beginPath();
                ctx.arc(px, py, p.size, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }

            // 4. Multi-layer liquid-glass harmonic orb (Muse core)
            const speedMult = st === 'speaking' ? 2.7 : st === 'thinking' ? 2.2 : st === 'listening' ? 1.5 : 1.0;
            const morphAmp = 3.2 + (st === 'speaking' ? bass * 10 + mid * 8 : st === 'listening' ? smoothMic * 11 : st === 'thinking' ? 5.5 : 1.8);

            // Outer translucent cobalt/indigo fluid wave
            const grad1 = ctx.createLinearGradient(cx - coreR, cy - coreR, cx + coreR, cy + coreR);
            grad1.addColorStop(0, pSecondary);
            grad1.addColorStop(1, pPrimary);
            drawHarmonicBlob(cx, cy, coreR + breathe * 0.7 + energyLift * 0.45, t * 1.15 * speedMult, morphAmp, 3, 5, grad1, 0.46);

            // Middle iridescent sky-aqua / thermal fluid wave
            const grad2 = ctx.createLinearGradient(cx + coreR, cy - coreR, cx - coreR, cy + coreR);
            grad2.addColorStop(0, pPrimary);
            grad2.addColorStop(0.55, pSecondary);
            grad2.addColorStop(1, pAccent);
            drawHarmonicBlob(cx, cy, coreR * 0.93 + breathe * 0.4 + energyLift * 0.35, -t * 1.45 * speedMult + 1.2, morphAmp * 0.85, 4, 3, grad2, 0.76);

            // Core luminous glass sphere
            const coreGrad = ctx.createRadialGradient(
                cx - coreR * 0.28,
                cy - coreR * 0.32,
                coreR * 0.08,
                cx,
                cy,
                coreR * 0.96
            );
            coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
            coreGrad.addColorStop(0.28, pPrimary);
            coreGrad.addColorStop(0.76, pSecondary);
            coreGrad.addColorStop(1, isLight ? 'rgba(14, 48, 105, 0.92)' : 'rgba(8, 18, 44, 0.96)');
            drawHarmonicBlob(cx, cy, coreR * 0.84 + breathe * 0.25 + energyLift * 0.25, t * 1.8 * speedMult + 2.4, morphAmp * 0.45, 3, 4, coreGrad, 0.96);

            // Glass rim specular highlight
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(cx, cy, coreR * 0.81 + energyLift * 0.2, -Math.PI * 0.82, -Math.PI * 0.18);
            ctx.stroke();
            ctx.restore();

            // 5. Expressive minimalist "Muse" companion eyes inside the luminous core
            const gazeX = st === 'thinking' ? Math.sin(t * 2.1) * 5.5 : Math.sin(t * 0.65) * 2.2;
            const gazeY = st === 'thinking' ? -4.5 + Math.cos(t * 1.8) * 1.5 : Math.cos(t * 0.5) * 1.2;
            const eyeSpacing = coreR * 0.33;
            const eyeBaseH = (st === 'listening' && !isMuted)
                ? 11 + smoothMic * 4.5
                : st === 'speaking'
                    ? 9.5 + high * 3.5
                    : 9.5;
            const eyeH = Math.max(1.6, eyeBaseH * (1 - blinkPhase * 0.88));
            const eyeW = 6.2;

            ctx.save();
            ctx.shadowColor = 'rgba(255, 255, 255, 0.85)';
            ctx.shadowBlur = 10;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';

            for (const dir of [-1, 1]) {
                const ex = cx + dir * eyeSpacing + gazeX;
                const ey = cy - 2 + gazeY;
                if (st === 'speaking' && smoothEnergy > 0.18 && blinkPhase < 0.2) {
                    // Warm expressive upward arc while speaking
                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
                    ctx.lineWidth = 3.2;
                    ctx.lineCap = 'round';
                    ctx.beginPath();
                    ctx.arc(ex, ey + 2.5, 6.2, Math.PI * 1.15, Math.PI * 1.85);
                    ctx.stroke();
                } else {
                    ctx.beginPath();
                    ctx.roundRect(ex - eyeW / 2, ey - eyeH / 2, eyeW, eyeH, eyeW / 2);
                    ctx.fill();
                }
            }

            // Subtle voice resonance arc below eyes when speaking
            if (st === 'speaking' || smoothEnergy > 0.1) {
                const mouthW = 10 + mid * 10;
                const mouthCurve = 3 + smoothEnergy * 8;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
                ctx.lineWidth = 2.2;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(cx - mouthW / 2 + gazeX * 0.6, cy + 12 + gazeY * 0.5);
                ctx.quadraticCurveTo(cx + gazeX * 0.6, cy + 12 + mouthCurve + gazeY * 0.5, cx + mouthW / 2 + gazeX * 0.6, cy + 12 + gazeY * 0.5);
                ctx.stroke();
            }
            ctx.restore();

            rafId = requestAnimationFrame(render);
        };

        rafId = requestAnimationFrame(render);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, [size, audioMetricsRef]);

    const ariaLabel = status === 'idle'
        ? 'Start SkyPilot Live Voice'
        : `SkyPilot Live avatar (${status})`;

    return (
        <button
            type="button"
            onClick={onClick || undefined}
            aria-label={ariaLabel}
            className={`live-avatar-wrap is-${status}`}
            style={{
                width: size,
                height: size,
                cursor: onClick ? 'pointer' : 'default',
            }}
        >
            <canvas
                ref={canvasRef}
                style={{ width: size, height: size, display: 'block' }}
            />
        </button>
    );
}
