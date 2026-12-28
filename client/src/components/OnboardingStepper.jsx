import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ShieldCheck, Wind, Map, MoveRight, CloudLightning } from 'lucide-react';
import AIModelStudio from './AIModelStudio.jsx';

export default function OnboardingStepper({ onComplete }) {
    const [step, setStep] = useState(1);
    const [liabilityChecked, setLiabilityChecked] = useState(false);

    return createPortal(
        <div style={{
            position: 'fixed', inset: 0, zIndex: 99999,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'var(--color-bg)',
            backgroundImage: 'radial-gradient(circle at 50% -20%, rgba(0,200,255,0.15), transparent 60%)',
            padding: 20,
        }}>
            <div style={{ position: 'absolute', top: '10%', left: '10%', width: 300, height: 300, background: 'var(--color-sky)', filter: 'blur(120px)', opacity: 0.1, borderRadius: '50%', animation: 'float-gentle 8s infinite alternate' }} />
            <div style={{ position: 'absolute', bottom: '10%', right: '10%', width: 250, height: 250, background: '#a855f7', filter: 'blur(100px)', opacity: 0.08, borderRadius: '50%', animation: 'float-gentle 6s infinite alternate-reverse' }} />

            <div className="skypilot-onboarding-card">
                <div style={{ display: 'flex', height: 4, background: 'var(--color-surface-3)', overflow: 'hidden', flexShrink: 0 }}>
                    <div style={{
                        width: `${(step / 3) * 100}%`,
                        background: 'var(--color-sky-gradient)',
                        transition: 'width 0.4s cubic-bezier(0.34, 1.06, 0.64, 1)',
                    }} />
                </div>

                <div style={{ padding: 'clamp(20px, 4vw, 30px) clamp(18px, 4vw, 28px)', overflowY: 'auto' }}>

                    {/* STEP 1: Intro */}
                    {step === 1 && (
                        <div style={{ animation: 'fade-in 0.35s ease' }}>
                            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 20 }}>
                                <div style={{
                                    width: 72, height: 72, borderRadius: 22,
                                    background: 'var(--color-sky-gradient)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    boxShadow: '0 12px 32px var(--color-sky-glow)',
                                    border: '1px solid rgba(255,255,255,0.2)',
                                }}>
                                    <Wind size={36} color="#fff" strokeWidth={2.5} />
                                </div>
                            </div>

                            <h1 style={{ fontSize: '1.7rem', fontWeight: 800, color: 'var(--color-text-heading)', textAlign: 'center', marginBottom: 12, fontFamily: 'var(--font-heading)' }}>
                                Welcome to Sky<span style={{ color: 'var(--color-sky)' }}>Pilot</span>
                            </h1>

                            <p style={{ fontSize: '0.94rem', color: 'var(--color-text-secondary)', textAlign: 'center', lineHeight: 1.6, marginBottom: 26 }}>
                                Your intelligent paragliding co-pilot. Just connect an API key (SkyPilot picks the fastest model automatically) or use free Chrome AI.
                            </p>

                            <div style={{ display: 'grid', gap: 12, marginBottom: 28 }}>
                                {[
                                    { icon: <Map size={19} color="var(--color-sky)" />, title: 'Interactive Map & Launch Sites', desc: 'Discover 2,360+ wind-verified launches with live GO / MARGINAL / NO-GO verdicts' },
                                    { icon: <CloudLightning size={19} color="#a855f7" />, title: 'Zero-Fuss Cloud AI', desc: 'Just paste a Gemini, Claude, OpenAI, or Grok key — SkyPilot picks the best model automatically' },
                                    { icon: <ShieldCheck size={19} color="#22c55e" />, title: 'Private BYOK + Free Chrome AI', desc: 'Keys stay strictly in your browser, with Chrome Gemini Nano & Instant Weather Briefs built in' },
                                ].map((feature, i) => (
                                    <div key={i} style={{
                                        display: 'flex', alignItems: 'center', gap: 14,
                                        background: 'var(--color-surface-2)', padding: 13, borderRadius: 15,
                                        border: '1px solid var(--color-border-subtle)',
                                    }}>
                                        <div style={{
                                            width: 38, height: 38, borderRadius: 11, background: 'var(--color-surface-3)',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                                        }}>
                                            {feature.icon}
                                        </div>
                                        <div>
                                            <div style={{ fontSize: '0.9rem', fontWeight: 600, color: 'var(--color-text-primary)' }}>{feature.title}</div>
                                            <div style={{ fontSize: '0.77rem', color: 'var(--color-text-muted)', marginTop: 2 }}>{feature.desc}</div>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            <button
                                type="button"
                                onClick={() => setStep(2)}
                                className="btn btn-primary"
                                style={{ width: '100%', padding: 15, borderRadius: 14, justifyContent: 'center', fontSize: '0.98rem' }}
                            >
                                Get Started <MoveRight size={18} />
                            </button>
                        </div>
                    )}

                    {/* STEP 2: Disclaimer */}
                    {step === 2 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, animation: 'fade-in 0.35s ease' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 15 }}>
                                <div style={{
                                    width: 46, height: 46, borderRadius: 14,
                                    background: 'rgba(245, 158, 11, 0.15)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    flexShrink: 0,
                                }}>
                                    <ShieldCheck size={23} color="#f59e0b" />
                                </div>
                                <div>
                                    <h2 style={{ fontSize: '1.22rem', fontWeight: 700, color: 'var(--color-text-heading)', margin: 0 }}>
                                        Educational Purposes Only
                                    </h2>
                                    <div style={{ fontSize: '0.84rem', color: 'var(--color-text-muted)', marginTop: 3 }}>
                                        Please read carefully before using SkyPilot
                                    </div>
                                </div>
                            </div>

                            <div style={{ fontSize: '0.9rem', color: 'var(--color-text-secondary)', lineHeight: 1.6 }}>
                                <p style={{ margin: '0 0 13px 0' }}>
                                    SkyPilot relies on algorithmic weather models and AI reasoning which <strong>can and will be wrong.</strong> Airflow near terrain is highly complex and micro-meteorological factors are often missed by these models.
                                </p>
                                <ul style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 8 }}>
                                    <li>This tool does not replace proper flight instruction, local site orientations, or your own piloting judgment.</li>
                                    <li>You must always <strong>do your own homework</strong>—check live weather sensors, windsocks, and consult with local pilots before launching.</li>
                                    <li>The developers of SkyPilot are <strong>not liable</strong> for any injury, loss, or damages resulting from the use of this application.</li>
                                </ul>
                            </div>

                            <label style={{
                                display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer',
                                background: 'var(--color-surface-2)', padding: '14px', borderRadius: 12,
                                border: liabilityChecked ? '1px solid var(--color-go)' : '1px solid var(--color-border-base)',
                            }}>
                                <input
                                    type="checkbox"
                                    checked={liabilityChecked}
                                    onChange={(e) => setLiabilityChecked(e.target.checked)}
                                    style={{ marginTop: 2, transform: 'scale(1.2)', accentColor: 'var(--color-go)', cursor: 'pointer' }}
                                />
                                <div style={{ fontSize: '0.83rem', color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>
                                    I understand this is AI-generated advice, it may be fatally incorrect, and the author carries <strong>ZERO</strong> liability for my safety.
                                </div>
                            </label>

                            <button
                                type="button"
                                onClick={() => {
                                    localStorage.setItem('skypilot_disclaimer_accepted', 'true');
                                    setStep(3);
                                }}
                                disabled={!liabilityChecked}
                                style={{
                                    width: '100%', padding: '14px 0', borderRadius: 12,
                                    background: liabilityChecked ? 'var(--color-sky-gradient)' : 'var(--color-surface-4)',
                                    border: 'none', color: liabilityChecked ? '#fff' : 'var(--color-text-dim)',
                                    fontSize: '0.95rem', fontWeight: 700, cursor: liabilityChecked ? 'pointer' : 'not-allowed',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                                }}
                            >
                                I Understand & Accept <MoveRight size={18} />
                            </button>
                        </div>
                    )}

                    {/* STEP 3: Choose Cloud AI (Default) or Local AI (FREE Fallback) */}
                    {step === 3 && (
                        <div style={{ animation: 'fade-in 0.35s ease' }}>
                            <h2 style={{ fontSize: '1.25rem', fontWeight: 800, color: 'var(--color-text-heading)', marginBottom: 4, marginTop: 0 }}>
                                Choose Your AI Engine
                            </h2>
                            <p style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)', marginBottom: 16, lineHeight: 1.45 }}>
                                Connect a Cloud API key for the best flight forecasts (Gemini has a free tier), or pick <strong>Local AI (FREE)</strong> as a zero-key fallback.
                            </p>

                            <AIModelStudio
                                variant="onboarding"
                                initialTab="cloud"
                                onSuccess={onComplete}
                            />

                            <button
                                type="button"
                                className="ai-studio-skip"
                                onClick={onComplete}
                            >
                                Skip for now
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
