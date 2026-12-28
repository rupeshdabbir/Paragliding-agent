import { memo, useRef, useEffect } from 'react';
import { useTheme } from '../../context/ThemeContext.jsx';

/**
 * SkyPilot v12 — 60 FPS Multi-State Paragliding AI Canvas Engine
 *
 * Renders a high-DPI circular twilight-sky aviation compass medallion with smooth
 * frame-to-frame parameter lerping across all 7 dynamic paragliding scenes:
 *  - `idle`:                5-cell Cobalt->Indigo->Cyan paraglider soaring over layered alpine ridges + hover updraft puff
 *  - `connecting`:          Takeoff climb on golden-emerald thermal ribbons + accelerating sweep ring
 *  - `listening`:           Voice-driven cyan wind streamlines + radial audio-reactive compass bars
 *  - `thinking`:            Playful banking thermal circling turn over glowing golden thermal spiral rings + AI motes
 *  - `toolKind='weather'`:  Wind-tunnel gusts, storm/cumulus clouds, wind streaks & fluttering striped ridge windsock
 *  - `toolKind='sites'`:    360° emerald-cobalt alpine terrain radar sweep lighting up glowing mountain launch beacons
 *  - `speaking`:            Audio-reactive harmonic Aurora wave + golden-cyan wingtip vortex trails + sonic rings
 *
 * Strictly respects `prefers-reduced-motion` (renders a single crisp high-DPI frame without animation loops).
 */
const SkyPilotAvatar = memo(function SkyPilotAvatar({
    state,
    status = 'idle',
    toolKind = null,
    previewHint = null,
    inputEnergy = 0,
    outputEnergy = 0,
    muted = false,
    audioMetricsRef = null,
    size = 220,
    onClick = null,
    className = '',
}) {
    const { theme } = useTheme();
    const canvasRef = useRef(null);
    const hoverRef = useRef(false);
    const propsRef = useRef({
        activeState: state || status || 'idle',
        toolKind,
        previewHint,
        inputEnergy,
        outputEnergy,
        muted,
        theme,
    });

    useEffect(() => {
        propsRef.current = {
            activeState: state || status || 'idle',
            toolKind,
            previewHint,
            inputEnergy,
            outputEnergy,
            muted,
            theme,
        };
    }, [state, status, toolKind, previewHint, inputEnergy, outputEnergy, muted, theme]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const ctx = canvas.getContext('2d');
        if (!ctx) return undefined;

        const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(size * dpr);
        canvas.height = Math.round(size * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const cx = size / 2;
        const cy = size / 2;
        const R = size * 0.455;
        const unit = size / 220;

        // Persistent smooth-lerped blend weights (zero harsh state cuts!)
        const blend = {
            connect: 0,
            listen: 0,
            thermal: 0,
            weather: 0,
            sites: 0,
            speak: 0,
            error: 0,
            hover: 0,
            mic: 0,
            agent: 0,
            glideX: 0,
            glideY: 0,
            roll: -0.09,
            scale: 1,
            ridgeSpeed: 0.22,
        };

        // Procedural scene particles
        const windLines = Array.from({ length: 16 }, (_, i) => ({
            x: (i / 16) * size,
            y: size * (0.16 + ((i * 37) % 62) / 100),
            len: (24 + (i % 4) * 14) * unit,
            speed: 1.2 + (i % 5) * 0.42,
            alpha: 0.24 + (i % 4) * 0.14,
        }));

        const clouds = [
            { x: size * 0.24, y: size * 0.27, s: 0.88 * unit, speed: 0.22, a: 0.15 },
            { x: size * 0.76, y: size * 0.34, s: 0.70 * unit, speed: 0.16, a: 0.12 },
            { x: size * 0.50, y: size * 0.20, s: 0.56 * unit, speed: 0.28, a: 0.10 },
        ];

        const beacons = [
            { rx: 0.24, ry: 0.73, phase: 0.2 },
            { rx: 0.40, ry: 0.69, phase: 1.4 },
            { rx: 0.57, ry: 0.72, phase: 2.7 },
            { rx: 0.72, ry: 0.67, phase: 4.1 },
            { rx: 0.84, ry: 0.75, phase: 5.2 },
        ];

        const hoverSparks = Array.from({ length: 8 }, (_, i) => ({
            xOff: (i - 3.5) * 14 * unit,
            phase: i * 0.78,
            size: (1.5 + (i % 3) * 0.7) * unit,
        }));

        const trailLeft = [];
        const trailRight = [];

        let t = 0;
        let ridgeOffset = 0;
        let radarAngle = -Math.PI * 0.5;
        let rafId = null;

        const lerp = (a, b, f) => a + (b - a) * f;

        const ridgeYAt = (x, offset, baseY, amp) => {
            const theta = ((x + offset) / size) * Math.PI * 2;
            const h =
                Math.sin(theta) * amp * 0.54
                + Math.sin(theta * 2 + 1.15) * amp * 0.28
                + Math.cos(theta * 3 - 0.55) * amp * 0.18;
            return baseY - h;
        };

        const drawRidge = (offset, baseY, amp, fill, crestStroke) => {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(0, size);
            const steps = 72;
            for (let i = 0; i <= steps; i++) {
                const x = (i / steps) * size;
                ctx.lineTo(x, ridgeYAt(x, offset, baseY, amp));
            }
            ctx.lineTo(size, size);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();

            if (crestStroke) {
                ctx.beginPath();
                for (let i = 0; i <= steps; i++) {
                    const x = (i / steps) * size;
                    const y = ridgeYAt(x, offset, baseY, amp);
                    if (i === 0) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                ctx.strokeStyle = crestStroke;
                ctx.lineWidth = 1.2 * unit;
                ctx.stroke();
            }
            ctx.restore();
        };

        const drawCloud = (x, y, s, alpha) => {
            ctx.save();
            ctx.translate(x, y);
            ctx.scale(s, s);
            ctx.fillStyle = `rgba(224, 242, 254, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(-20, 3, 11, 0, Math.PI * 2);
            ctx.arc(-6, -3, 15, 0, Math.PI * 2);
            ctx.arc(11, -1, 13, 0, Math.PI * 2);
            ctx.arc(24, 4, 9, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        };

        const drawWindsock = (x, y, strength, alpha) => {
            if (alpha <= 0.02) return;
            ctx.save();
            ctx.globalAlpha = alpha;
            const poleH = 22 * unit;
            // Mast pole
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 1.6 * unit;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x, y - poleH);
            ctx.stroke();

            // Fluttering 4-stripe orange/white windsock cone
            const tipY = y - poleH + 2 * unit;
            const segs = 4;
            const totalLen = (18 + strength * 7) * unit;
            const droop = (1 - Math.min(1, strength)) * 5 * unit;

            for (let i = 0; i < segs; i++) {
                const u0 = i / segs;
                const u1 = (i + 1) / segs;
                const x0 = x + u0 * totalLen;
                const x1 = x + u1 * totalLen;
                const flutter0 = Math.sin(t * 11 - u0 * 5.2) * (1.2 + u0 * 2.8) * unit;
                const flutter1 = Math.sin(t * 11 - u1 * 5.2) * (1.2 + u1 * 2.8) * unit;
                const y0 = tipY + u0 * droop + flutter0;
                const y1 = tipY + u1 * droop + flutter1;
                const r0 = (3.5 - u0 * 1.7) * unit;
                const r1 = (3.5 - u1 * 1.7) * unit;

                ctx.beginPath();
                ctx.moveTo(x0, y0 - r0);
                ctx.lineTo(x1, y1 - r1);
                ctx.lineTo(x1, y1 + r1);
                ctx.lineTo(x0, y0 + r0);
                ctx.closePath();
                ctx.fillStyle = i % 2 === 0 ? '#f97316' : '#f8fafc';
                ctx.fill();
            }
            ctx.restore();
        };

        const drawParaglider = (x, y, rollRad, scaleX, scaleY, glowBoost) => {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(rollRad);
            ctx.scale(scaleX * unit, scaleY * unit);

            // Aurora breathing AI halo behind the 5-cell canopy
            const auraR = 46 + glowBoost * 16;
            const aura = ctx.createRadialGradient(0, -10, 4, 0, -8, auraR);
            aura.addColorStop(0, `rgba(56, 189, 248, ${(0.34 + glowBoost * 0.24).toFixed(3)})`);
            aura.addColorStop(0.5, `rgba(99, 102, 241, ${(0.18 + glowBoost * 0.14).toFixed(3)})`);
            aura.addColorStop(0.8, `rgba(168, 85, 247, ${(0.07 + glowBoost * 0.08).toFixed(3)})`);
            aura.addColorStop(1, 'rgba(99, 102, 241, 0)');
            ctx.fillStyle = aura;
            ctx.beginPath();
            ctx.arc(0, -8, auraR, 0, Math.PI * 2);
            ctx.fill();

            // Converging suspension / riser lines
            ctx.strokeStyle = 'rgba(186, 230, 253, 0.74)';
            ctx.lineWidth = 1.1;
            ctx.lineCap = 'round';
            const lines = [
                [-31, -3, -1.6, 22],
                [-18, -7.5, -0.8, 22],
                [0, -9, 0, 22],
                [18, -7.5, 0.8, 22],
                [31, -3, 1.6, 22],
            ];
            ctx.beginPath();
            for (const [x1, y1, x2, y2] of lines) {
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
            }
            ctx.stroke();

            // Sculpted 5-cell elliptical Cobalt -> Indigo -> Cyan canopy
            const canopyGrad = ctx.createLinearGradient(-36, -16, 36, -4);
            canopyGrad.addColorStop(0, '#22d3ee');
            canopyGrad.addColorStop(0.48, '#38bdf8');
            canopyGrad.addColorStop(1, '#6366f1');

            ctx.beginPath();
            ctx.moveTo(-36, -1);
            ctx.bezierCurveTo(-29, -18, -13, -24, 0, -24);
            ctx.bezierCurveTo(13, -24, 29, -18, 36, -1);
            ctx.bezierCurveTo(29.5, -5.5, 23, -6.5, 17.5, -5.5);
            ctx.bezierCurveTo(11.5, -8, 5.5, -8.8, 0, -8);
            ctx.bezierCurveTo(-5.5, -8.8, -11.5, -8, -17.5, -5.5);
            ctx.bezierCurveTo(-23, -6.5, -29.5, -5.5, -36, -1);
            ctx.closePath();
            ctx.fillStyle = canopyGrad;
            ctx.fill();

            // Specular leading-edge highlight
            const hiGrad = ctx.createLinearGradient(-30, -21, 30, -9);
            hiGrad.addColorStop(0, 'rgba(224, 242, 254, 0.78)');
            hiGrad.addColorStop(0.55, 'rgba(186, 230, 253, 0.24)');
            hiGrad.addColorStop(1, 'rgba(199, 210, 254, 0.45)');
            ctx.beginPath();
            ctx.moveTo(-30.5, -7.5);
            ctx.bezierCurveTo(-24, -18.5, -11.5, -22.5, 0, -22.5);
            ctx.bezierCurveTo(11.5, -22.5, 24, -18.5, 30.5, -7.5);
            ctx.bezierCurveTo(23, -14, 11.5, -17.5, 0, -17.5);
            ctx.bezierCurveTo(-11.5, -17.5, -23, -14, -30.5, -7.5);
            ctx.closePath();
            ctx.fillStyle = hiGrad;
            ctx.fill();

            // 4 aerodynamic cell-rib seams
            ctx.strokeStyle = 'rgba(11, 20, 44, 0.36)';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(-17, -20.5); ctx.quadraticCurveTo(-20, -13, -17.5, -5.8);
            ctx.moveTo(-6.5, -23.4); ctx.quadraticCurveTo(-7.8, -15.5, -7, -8.2);
            ctx.moveTo(6.5, -23.4); ctx.quadraticCurveTo(7.8, -15.5, 7, -8.2);
            ctx.moveTo(17, -20.5); ctx.quadraticCurveTo(20, -13, 17.5, -5.8);
            ctx.stroke();

            // Tucked streamlined pilot pod silhouette
            ctx.fillStyle = '#f2f6ff';
            ctx.beginPath();
            ctx.arc(2.5, 21, 3.1, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#cbd5e1';
            ctx.beginPath();
            ctx.moveTo(-6, 26);
            ctx.bezierCurveTo(-3, 23, 2.5, 22.8, 6.5, 24.2);
            ctx.bezierCurveTo(8.2, 25, 8, 27.2, 5.5, 28);
            ctx.bezierCurveTo(1, 29.2, -4.5, 28.5, -6.8, 27.2);
            ctx.bezierCurveTo(-7.5, 26.8, -7, 26.4, -6, 26);
            ctx.closePath();
            ctx.fill();

            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(-4, 26.5);
            ctx.quadraticCurveTo(0.5, 25.5, 5, 26.2);
            ctx.stroke();

            ctx.restore();
        };

        const renderFrame = () => {
            const {
                activeState,
                toolKind: curTool,
                previewHint: curPreview,
                inputEnergy: propIn,
                outputEnergy: propOut,
                muted: isMuted,
                theme: curTheme,
            } = propsRef.current;

            const isLight = curTheme === 'light';
            const metrics = audioMetricsRef?.current || { micLevel: 0, agentLevel: 0, bands: [0, 0, 0, 0, 0] };
            const bands = metrics.bands || [0, 0, 0, 0, 0];

            const dt = reducedMotion ? 0 : 0.0167;
            t += dt;

            // Resolve active scene weights (previewHint gently previews scenes on idle!)
            const effectiveTool = activeState === 'idle' ? curPreview : curTool;
            const targetConnect = activeState === 'connecting' || activeState === 'reconnecting' ? 1 : 0;
            const targetListen = activeState === 'listening' && !isMuted ? 1 : 0;
            const targetWeather = effectiveTool === 'weather' ? 1 : 0;
            const targetSites = effectiveTool === 'sites' ? 1 : 0;
            const targetThermal =
                (activeState === 'thinking' && !targetWeather && !targetSites)
                || effectiveTool === 'thinking'
                    ? 1
                    : 0;
            const targetSpeak = activeState === 'speaking' ? 1 : 0;
            const targetError = activeState === 'error' ? 1 : 0;
            const targetHover = hoverRef.current && !reducedMotion ? 1 : 0;

            const rawMic = activeState === 'listening' && !isMuted
                ? Math.max(metrics.micLevel || 0, propIn || 0)
                : 0;
            const rawAgent = activeState === 'speaking'
                ? Math.max(metrics.agentLevel || 0, propOut || 0, 0.24 + 0.14 * Math.sin(t * 7.2))
                : Math.max(metrics.agentLevel || 0, propOut || 0);

            const lf = reducedMotion ? 1 : 0.09;
            blend.connect = lerp(blend.connect, targetConnect, lf);
            blend.listen = lerp(blend.listen, targetListen, lf);
            blend.thermal = lerp(blend.thermal, targetThermal, lf);
            blend.weather = lerp(blend.weather, targetWeather, lf);
            blend.sites = lerp(blend.sites, targetSites, lf);
            blend.speak = lerp(blend.speak, targetSpeak, lf);
            blend.error = lerp(blend.error, targetError, lf);
            blend.hover = lerp(blend.hover, targetHover, 0.12);
            blend.mic = lerp(blend.mic, rawMic, 0.22);
            blend.agent = lerp(blend.agent, rawAgent, 0.22);

            const speedTarget = 0.22 + blend.weather * 1.15 + blend.listen * (0.35 + blend.mic * 0.9) + blend.speak * 0.35 + blend.sites * 0.2;
            blend.ridgeSpeed = lerp(blend.ridgeSpeed, speedTarget, 0.08);
            ridgeOffset = (ridgeOffset + blend.ridgeSpeed * (reducedMotion ? 0 : 0.85)) % size;
            radarAngle += dt * (1.8 + blend.sites * 1.4);

            ctx.clearRect(0, 0, size, size);

            // Outer ambient medallion glow
            const outerGlow = ctx.createRadialGradient(cx, cy, R * 0.8, cx, cy, size * 0.5);
            if (blend.error > 0.3) {
                outerGlow.addColorStop(0, 'rgba(244, 63, 94, 0.22)');
            } else if (blend.thermal > 0.3) {
                outerGlow.addColorStop(0, 'rgba(251, 191, 36, 0.24)');
            } else if (blend.sites > 0.3) {
                outerGlow.addColorStop(0, 'rgba(52, 211, 153, 0.24)');
            } else {
                outerGlow.addColorStop(0, `rgba(56, 189, 248, ${(0.18 + blend.speak * 0.16 + blend.hover * 0.12).toFixed(3)})`);
            }
            outerGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = outerGlow;
            ctx.beginPath();
            ctx.arc(cx, cy, size * 0.5, 0, Math.PI * 2);
            ctx.fill();

            // ── CLIP INSIDE CIRCULAR AVIATION MEDALLION ──
            ctx.save();
            ctx.beginPath();
            ctx.arc(cx, cy, R, 0, Math.PI * 2);
            ctx.clip();

            // 1. Twilight Alpine Sky Backdrop (always deep atmospheric instrument dial)
            const skyGrad = ctx.createRadialGradient(cx, cy * 0.72, 10 * unit, cx, cy, R * 1.15);
            if (blend.weather > 0.4) {
                skyGrad.addColorStop(0, '#183766');
                skyGrad.addColorStop(0.55, '#0c1c3b');
                skyGrad.addColorStop(1, '#060c1a');
            } else if (blend.thermal > 0.4) {
                skyGrad.addColorStop(0, '#222b52');
                skyGrad.addColorStop(0.55, '#101a38');
                skyGrad.addColorStop(1, '#070b18');
            } else {
                skyGrad.addColorStop(0, isLight ? '#1a366b' : '#162d5e');
                skyGrad.addColorStop(0.58, '#0c1733');
                skyGrad.addColorStop(1, '#060a16');
            }
            ctx.fillStyle = skyGrad;
            ctx.fillRect(0, 0, size, size);

            // 2. Drifting Parallax Clouds (denser & faster during Weather scene)
            for (const cl of clouds) {
                if (!reducedMotion) {
                    cl.x -= (cl.speed + blend.weather * 0.85) * unit;
                    if (cl.x < -40 * unit) cl.x = size + 40 * unit;
                }
                const cloudAlpha = cl.a + blend.weather * 0.16;
                drawCloud(cl.x, cl.y, cl.s * (1 + blend.weather * 0.25), cloudAlpha);
            }

            // 3. Weather & Listening Wind Streamlines + Gust Streaks
            const windVis = Math.max(blend.weather, blend.listen * (0.45 + blend.mic * 0.9), blend.hover * 0.35);
            if (windVis > 0.03) {
                ctx.save();
                for (let i = 0; i < windLines.length; i++) {
                    const wl = windLines[i];
                    if (!reducedMotion) {
                        wl.x -= wl.speed * (1.2 + blend.weather * 2.6 + blend.mic * 2.2) * unit;
                        if (wl.x + wl.len < 0) {
                            wl.x = size + 16 * unit;
                            wl.y = size * (0.14 + ((i * 29 + Math.floor(t * 17)) % 58) / 100);
                        }
                    }
                    const yWave = Math.sin(t * 3 + i) * (2.5 + blend.weather * 3) * unit;
                    const grad = ctx.createLinearGradient(wl.x, wl.y, wl.x + wl.len, wl.y);
                    grad.addColorStop(0, 'rgba(56, 189, 248, 0)');
                    grad.addColorStop(0.5, i % 3 === 0 && blend.weather > 0.3
                        ? `rgba(125, 211, 252, ${(wl.alpha * windVis).toFixed(3)})`
                        : `rgba(56, 189, 248, ${(wl.alpha * windVis).toFixed(3)})`);
                    grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
                    ctx.strokeStyle = grad;
                    ctx.lineWidth = (1.1 + blend.weather * 0.7) * unit;
                    ctx.lineCap = 'round';
                    ctx.beginPath();
                    ctx.moveTo(wl.x, wl.y + yWave);
                    ctx.quadraticCurveTo(wl.x + wl.len * 0.5, wl.y + yWave - 3 * unit, wl.x + wl.len, wl.y + yWave + blend.weather * 4 * unit);
                    ctx.stroke();
                }
                ctx.restore();
            }

            // 4. Thermal Spiral Rings & Connecting Thermal Updraft Ribbons
            const thermalVis = Math.max(blend.thermal, blend.connect * 0.85);
            if (thermalVis > 0.03) {
                ctx.save();
                ctx.globalAlpha = thermalVis;
                // Rising golden-amber elliptical thermal vortex rings
                for (let i = 0; i < 4; i++) {
                    const cycle = (t * 0.65 + i * 0.25) % 1;
                    const ryPos = size * (0.82 - cycle * 0.44);
                    const rxRad = (24 + cycle * 26) * unit;
                    const ryRad = (7 + cycle * 5) * unit;
                    const fade = Math.sin(cycle * Math.PI);
                    ctx.strokeStyle = i % 2 === 0
                        ? `rgba(251, 191, 36, ${(fade * 0.68).toFixed(3)})`
                        : `rgba(52, 211, 153, ${(fade * 0.62).toFixed(3)})`;
                    ctx.lineWidth = 1.6 * unit;
                    ctx.beginPath();
                    ctx.ellipse(cx + Math.sin(t * 2 + i) * 6 * unit, ryPos, rxRad, ryRad, 0, 0, Math.PI * 2);
                    ctx.stroke();
                }
                // Orbiting Aurora AI reasoning spark motes
                for (let i = 0; i < 6; i++) {
                    const ang = t * 2.2 + (i / 6) * Math.PI * 2;
                    const ox = cx + Math.cos(ang) * 44 * unit;
                    const oy = cy - 8 * unit + Math.sin(ang) * 20 * unit;
                    ctx.fillStyle = i % 2 === 0 ? '#fbbf24' : '#a855f7';
                    ctx.beginPath();
                    ctx.arc(ox, oy, 2.1 * unit, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            }

            // 5. Speaking: 60 FPS Harmonic Aurora Wave + Expanding Sonic Rings
            if (blend.speak > 0.03) {
                ctx.save();
                ctx.globalAlpha = blend.speak;
                // Sonic rings radiating smoothly from canopy
                for (let r = 0; r < 3; r++) {
                    const prog = (t * 0.85 + r / 3) % 1;
                    const sr = (26 + prog * 66) * unit;
                    const sAlpha = (1 - prog) * (0.28 + blend.agent * 0.42);
                    ctx.strokeStyle = r % 2 === 0
                        ? `rgba(56, 189, 248, ${sAlpha.toFixed(3)})`
                        : `rgba(168, 85, 247, ${sAlpha.toFixed(3)})`;
                    ctx.lineWidth = 1.5 * unit;
                    ctx.beginPath();
                    ctx.arc(cx, cy - 10 * unit, sr, 0, Math.PI * 2);
                    ctx.stroke();
                }

                // Flowing multi-band harmonic Aurora wave beneath wing
                const waveGrad = ctx.createLinearGradient(cx - R, cy, cx + R, cy);
                waveGrad.addColorStop(0, 'rgba(56, 189, 248, 0.05)');
                waveGrad.addColorStop(0.35, 'rgba(56, 189, 248, 0.85)');
                waveGrad.addColorStop(0.65, 'rgba(168, 85, 247, 0.82)');
                waveGrad.addColorStop(1, 'rgba(52, 211, 153, 0.1)');
                ctx.strokeStyle = waveGrad;
                ctx.lineWidth = 2.1 * unit;
                ctx.beginPath();
                const bass = bands[0] || blend.agent;
                const mid = bands[2] || blend.agent;
                for (let i = 0; i <= 64; i++) {
                    const u = i / 64;
                    const wx = u * size;
                    const env = Math.sin(u * Math.PI);
                    const amp = (5 + bass * 14 + mid * 10) * unit * env;
                    const wy = cy + 26 * unit + Math.sin(u * Math.PI * 5 - t * 6.5) * amp;
                    if (i === 0) ctx.moveTo(wx, wy);
                    else ctx.lineTo(wx, wy);
                }
                ctx.stroke();
                ctx.restore();
            }

            // 6. Layered Parallax Alpine Mountain Ridges
            drawRidge(ridgeOffset * 0.55, size * 0.77, 17 * unit, '#15274e', 'rgba(125, 211, 252, 0.18)');
            drawRidge(ridgeOffset, size * 0.84, 15 * unit, '#0b1630', 'rgba(56, 189, 248, 0.28)');

            // 7. Weather Windsock on Alpine Ridge Peak
            if (blend.weather > 0.03) {
                const sockX = size * 0.73;
                const sockY = ridgeYAt(sockX, ridgeOffset, size * 0.84, 15 * unit) + 2 * unit;
                drawWindsock(sockX, sockY, 0.65 + 0.35 * Math.sin(t * 4), blend.weather);
            }

            // 8. Sites Search: 360° Emerald-Cobalt Alpine Terrain Radar Sweep + Pulsing Launch Beacons
            if (blend.sites > 0.03) {
                ctx.save();
                ctx.globalAlpha = blend.sites;

                // Subtle radar range rings
                ctx.strokeStyle = 'rgba(52, 211, 153, 0.16)';
                ctx.lineWidth = 1 * unit;
                for (const rr of [0.35, 0.62, 0.86]) {
                    ctx.beginPath();
                    ctx.arc(cx, cy + 16 * unit, R * rr, 0, Math.PI * 2);
                    ctx.stroke();
                }

                // Sweeping radar wedge beam
                const beamOriginY = cy + 16 * unit;
                const wedgeGrad = ctx.createRadialGradient(cx, beamOriginY, 4 * unit, cx, beamOriginY, R);
                wedgeGrad.addColorStop(0, 'rgba(52, 211, 153, 0.34)');
                wedgeGrad.addColorStop(0.65, 'rgba(56, 189, 248, 0.14)');
                wedgeGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
                ctx.fillStyle = wedgeGrad;
                ctx.beginPath();
                ctx.moveTo(cx, beamOriginY);
                ctx.arc(cx, beamOriginY, R * 1.1, radarAngle - 0.65, radarAngle);
                ctx.closePath();
                ctx.fill();

                ctx.strokeStyle = 'rgba(52, 211, 153, 0.75)';
                ctx.lineWidth = 1.6 * unit;
                ctx.beginPath();
                ctx.moveTo(cx, beamOriginY);
                ctx.lineTo(cx + Math.cos(radarAngle) * R, beamOriginY + Math.sin(radarAngle) * R);
                ctx.stroke();

                // Pulsing glowing launch beacons on mountain peaks
                for (const b of beacons) {
                    const bx = size * b.rx;
                    const by = ridgeYAt(bx, ridgeOffset * 0.55, size * 0.77, 17 * unit) + 1 * unit;
                    const pulse = (t * 1.4 + b.phase) % 1;
                    ctx.strokeStyle = `rgba(52, 211, 153, ${((1 - pulse) * 0.75).toFixed(3)})`;
                    ctx.lineWidth = 1.3 * unit;
                    ctx.beginPath();
                    ctx.arc(bx, by, (3 + pulse * 10) * unit, 0, Math.PI * 2);
                    ctx.stroke();

                    ctx.fillStyle = '#34d399';
                    ctx.beginPath();
                    ctx.arc(bx, by, 2.7 * unit, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            }

            // 9. Playful Hover Updraft Sparkles
            if (blend.hover > 0.04) {
                ctx.save();
                ctx.globalAlpha = blend.hover;
                for (const sp of hoverSparks) {
                    const p = (t * 1.5 + sp.phase) % 1;
                    const sx = cx + sp.xOff + Math.sin(t * 4 + sp.phase) * 4 * unit;
                    const sy = cy + 28 * unit - p * 54 * unit;
                    const a = Math.sin(p * Math.PI);
                    ctx.fillStyle = sp.phase % 1.5 < 0.75
                        ? `rgba(251, 191, 36, ${(a * 0.9).toFixed(3)})`
                        : `rgba(52, 211, 153, ${(a * 0.85).toFixed(3)})`;
                    ctx.beginPath();
                    ctx.arc(sx, sy, sp.size, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.restore();
            }

            // 10. Compute Smooth Lerped Paraglider Flight Path Across All States
            const idleX = Math.sin(t * 1.15) * 6 * unit;
            const idleY = Math.sin(t * 1.55 - 0.5) * 4.5 * unit;
            const thermalX = Math.sin(t * 2.4) * 20 * unit;
            const thermalY = Math.sin(t * 4.8) * 6.5 * unit - 6 * unit;
            const connectY = -12 * unit + Math.sin(t * 3.2) * 3 * unit;
            const listenY = -blend.mic * 12 * unit + Math.sin(t * 2.6) * 3 * unit;
            const speakY = -blend.agent * 8 * unit + Math.sin(t * 4.5) * 4 * unit;
            const hoverLift = -blend.hover * 7 * unit;

            const targetX =
                idleX * (1 - blend.thermal)
                + thermalX * blend.thermal
                + Math.sin(t * 3.8) * 5 * unit * blend.weather;
            const targetY =
                -10 * unit
                + idleY * (1 - blend.thermal - blend.connect * 0.5)
                + thermalY * blend.thermal
                + connectY * blend.connect
                + listenY * blend.listen
                + speakY * blend.speak
                + hoverLift;

            const targetRoll =
                (-0.07 + Math.cos(t * 1.15) * 0.07) * (1 - blend.thermal)
                + Math.cos(t * 2.4) * 0.30 * blend.thermal
                - 0.14 * blend.connect
                + Math.sin(t * 4.2) * (0.06 + blend.mic * 0.14) * blend.listen
                + Math.sin(t * 6.5) * 0.10 * blend.weather
                - 0.08 * blend.hover;

            const targetScale = 1.0 + blend.hover * 0.06 + blend.speak * (blend.agent * 0.06) + blend.connect * 0.04;

            blend.glideX = lerp(blend.glideX, targetX, 0.12);
            blend.glideY = lerp(blend.glideY, targetY, 0.12);
            blend.roll = lerp(blend.roll, targetRoll, 0.12);
            blend.scale = lerp(blend.scale, targetScale, 0.12);

            const gx = cx + blend.glideX;
            const gy = cy + blend.glideY;

            // Wingtip vortex trails during Speaking & Weather scenes
            const trailVis = Math.max(blend.speak * (0.45 + blend.agent * 0.7), blend.weather * 0.55);
            if (!reducedMotion && trailVis > 0.05) {
                const cosR = Math.cos(blend.roll);
                const sinR = Math.sin(blend.roll);
                const span = 35 * unit * blend.scale;
                trailLeft.push({ x: gx - cosR * span, y: gy - sinR * span });
                trailRight.push({ x: gx + cosR * span, y: gy + sinR * span });
                if (trailLeft.length > 18) trailLeft.shift();
                if (trailRight.length > 18) trailRight.shift();

                for (const [pts, color] of [
                    [trailLeft, '56, 189, 248'],
                    [trailRight, '251, 191, 36'],
                ]) {
                    for (let i = 1; i < pts.length; i++) {
                        const a = (i / pts.length) * 0.55 * trailVis;
                        ctx.strokeStyle = `rgba(${color}, ${a.toFixed(3)})`;
                        ctx.lineWidth = (1.1 + (i / pts.length) * 1.4) * unit;
                        ctx.lineCap = 'round';
                        ctx.beginPath();
                        ctx.moveTo(pts[i - 1].x - (pts.length - i) * 1.1 * unit, pts[i - 1].y);
                        ctx.lineTo(pts[i].x - (pts.length - i) * 1.1 * unit, pts[i].y);
                        ctx.stroke();
                    }
                }
            } else {
                trailLeft.length = 0;
                trailRight.length = 0;
            }

            // Slight horizontal span foreshortening during dramatic thermal bank
            const bankForeshorten = 1 - Math.abs(Math.sin(blend.roll)) * 0.14 * blend.thermal;
            const glowBoost = Math.max(blend.speak * blend.agent, blend.thermal * 0.65, blend.hover * 0.55);
            drawParaglider(gx, gy, blend.roll, blend.scale * bankForeshorten, blend.scale, glowBoost);

            ctx.restore();

            // ── OUTER AVIATION COMPASS INSTRUMENT BEZEL ──
            ctx.save();
            ctx.strokeStyle = blend.error > 0.3
                ? 'rgba(251, 113, 133, 0.55)'
                : isLight
                    ? 'rgba(15, 31, 61, 0.22)'
                    : 'rgba(148, 175, 224, 0.24)';
            ctx.lineWidth = 1.6 * unit;
            ctx.beginPath();
            ctx.arc(cx, cy, R, 0, Math.PI * 2);
            ctx.stroke();

            // 36 Compass Ticks + Radial Audio-Reactive Bars when Listening/Speaking
            for (let i = 0; i < 36; i++) {
                const ang = (i / 36) * Math.PI * 2 - Math.PI / 2;
                const major = i % 9 === 0;
                const reactiveBar =
                    (blend.listen * blend.mic + blend.speak * blend.agent)
                    * (4 + Math.abs(Math.sin(t * 7 + i * 0.85)) * 7) * unit;
                const rIn = R - (major ? 6.5 : 3.2) * unit;
                const rOut = R + reactiveBar;

                ctx.strokeStyle = reactiveBar > 1.2 * unit
                    ? `rgba(56, 189, 248, ${(0.45 + Math.min(0.5, reactiveBar / (12 * unit))).toFixed(2)})`
                    : major
                        ? 'rgba(56, 189, 248, 0.6)'
                        : 'rgba(148, 175, 224, 0.22)';
                ctx.lineWidth = (major ? 1.6 : 1.0) * unit;
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
                ctx.lineTo(cx + Math.cos(ang) * rOut, cy + Math.sin(ang) * rOut);
                ctx.stroke();
            }

            // Crisp N / E / S / W Micro-Markers inside Compass Rim
            ctx.font = `600 ${Math.round(8.5 * unit)}px "JetBrains Mono Variable", monospace`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = 'rgba(159, 176, 204, 0.65)';
            const labelR = R - 13 * unit;
            ctx.fillText('N', cx, cy - labelR);
            ctx.fillText('E', cx + labelR, cy);
            ctx.fillText('S', cx, cy + labelR);
            ctx.fillText('W', cx - labelR, cy);

            // Dynamic Active Sweep Arc around Bezel (Connecting / Weather / Sites / Thermal / Speaking)
            const sweepVis = Math.max(blend.connect, blend.weather, blend.sites, blend.thermal, blend.speak * 0.75, 0.28);
            const sweepSpeed = 1.1 + blend.connect * 2.4 + blend.weather * 1.4 + blend.thermal * 1.1;
            const sweepStart = t * sweepSpeed - Math.PI / 2;
            const sweepSpan = Math.PI * (0.36 + blend.connect * 0.35 + blend.speak * 0.2);
            const sweepEnd = sweepStart + sweepSpan;

            const sweepGrad = ctx.createLinearGradient(
                cx + Math.cos(sweepStart) * R,
                cy + Math.sin(sweepStart) * R,
                cx + Math.cos(sweepEnd) * R,
                cy + Math.sin(sweepEnd) * R
            );
            if (blend.thermal > 0.4) {
                sweepGrad.addColorStop(0, 'rgba(251, 191, 36, 0.05)');
                sweepGrad.addColorStop(1, '#fbbf24');
            } else if (blend.sites > 0.4) {
                sweepGrad.addColorStop(0, 'rgba(52, 211, 153, 0.05)');
                sweepGrad.addColorStop(1, '#34d399');
            } else {
                sweepGrad.addColorStop(0, 'rgba(56, 189, 248, 0.05)');
                sweepGrad.addColorStop(0.65, '#38bdf8');
                sweepGrad.addColorStop(1, '#34d399');
            }
            ctx.globalAlpha = sweepVis;
            ctx.strokeStyle = sweepGrad;
            ctx.lineWidth = (2.2 + blend.connect * 1.0) * unit;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.arc(cx, cy, R, sweepStart, sweepEnd);
            ctx.stroke();
            ctx.restore();

            if (!reducedMotion) {
                rafId = requestAnimationFrame(renderFrame);
            }
        };

        renderFrame();

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
        };
    }, [size, audioMetricsRef]);

    const activeState = state || status || 'idle';
    const ariaLabel = activeState === 'idle'
        ? 'Start SkyPilot Live Voice'
        : `SkyPilot Live paraglider avatar (${activeState})`;

    return (
        <button
            type="button"
            onClick={onClick || undefined}
            onMouseEnter={() => { hoverRef.current = true; }}
            onMouseLeave={() => { hoverRef.current = false; }}
            aria-label={ariaLabel}
            className={`live-avatar-wrap is-${activeState} ${className}`}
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
});

export default SkyPilotAvatar;
