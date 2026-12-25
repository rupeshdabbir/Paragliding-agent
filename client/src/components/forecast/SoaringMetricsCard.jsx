import { Layers, Cloud, Flame, Zap } from 'lucide-react';

/**
 * Displays real paragliding soaring & atmospheric stability telemetry:
 * Wind Shear (speed delta & direction shift aloft), LCL Cloudbase AGL,
 * Thermal Ceiling (Boundary Layer Height), and CAPE / Overdevelopment Risk.
 */
export default function SoaringMetricsCard({ soaring }) {
    if (!soaring) return null;

    const {
        maxShearMph,
        maxDirShiftDeg,
        shearRisk,
        avgCloudbaseAglFt,
        minCloudbaseAglFt,
        maxBoundaryLayerFt,
        maxCape,
        thermalLevel,
        overdevelopmentRisk,
    } = soaring;

    const shearColor =
        shearRisk === 'SEVERE'
            ? 'var(--color-no-go)'
            : shearRisk === 'MODERATE'
                ? 'var(--color-marginal)'
                : 'var(--color-go)';

    const cloudbaseColor =
        minCloudbaseAglFt != null && minCloudbaseAglFt < 600
            ? 'var(--color-no-go)'
            : avgCloudbaseAglFt != null && avgCloudbaseAglFt < 1500
                ? 'var(--color-marginal)'
                : 'var(--color-sky)';

    const capeColor =
        overdevelopmentRisk
            ? 'var(--color-no-go)'
            : maxCape != null && maxCape >= 400
                ? 'var(--color-go)'
                : 'var(--color-text-heading)';

    const items = [
        {
            key: 'shear',
            icon: <Layers size={13} color={shearColor} />,
            label: 'Wind Shear',
            value: shearRisk === 'SEVERE' ? 'Severe' : shearRisk === 'MODERATE' ? 'Moderate' : 'Low',
            sub: `+${maxShearMph || 0} mph · Δ${maxDirShiftDeg || 0}°`,
            color: shearColor,
        },
        {
            key: 'cloudbase',
            icon: <Cloud size={13} color={cloudbaseColor} />,
            label: 'Cloudbase (LCL)',
            value: avgCloudbaseAglFt != null ? `${avgCloudbaseAglFt.toLocaleString()} ft` : '—',
            sub: minCloudbaseAglFt != null && minCloudbaseAglFt < 600 ? 'Fog / low cloud risk' : 'AGL above launch',
            color: cloudbaseColor,
        },
        {
            key: 'blh',
            icon: <Flame size={13} color="var(--color-amber)" />,
            label: 'Thermal Top',
            value: maxBoundaryLayerFt != null ? `${maxBoundaryLayerFt.toLocaleString()} ft` : '—',
            sub: thermalLevel === 'STRONG' ? 'Strong lift' : thermalLevel === 'MODERATE' ? 'Moderate lift' : thermalLevel === 'OVERDEVELOPMENT' ? 'Storm risk' : 'Stable layer',
            color: 'var(--color-text-heading)',
        },
        {
            key: 'cape',
            icon: <Zap size={13} color={capeColor} />,
            label: 'CAPE',
            value: maxCape != null ? `${maxCape} J/kg` : '—',
            sub: overdevelopmentRisk ? '⚠️ Cu-nim hazard' : maxCape != null && maxCape >= 400 ? 'Active convection' : 'Low storm risk',
            color: capeColor,
        },
    ];

    return (
        <div>
            <div style={{ fontSize: '0.7rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'var(--color-text-dim)', marginBottom: 8 }}>
                Soaring &amp; Wind Shear Telemetry
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                {items.map((item) => (
                    <div
                        key={item.key}
                        style={{
                            padding: '10px 12px',
                            borderRadius: 12,
                            background: 'var(--color-surface-2)',
                            border: '1px solid var(--color-border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 3,
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: '0.67rem', color: 'var(--color-text-muted)', fontWeight: 600 }}>
                            {item.icon}
                            <span>{item.label}</span>
                        </div>
                        <div style={{ fontSize: '0.92rem', fontWeight: 800, color: item.color, fontFamily: 'var(--font-heading)' }}>
                            {item.value}
                        </div>
                        <div style={{ fontSize: '0.64rem', color: 'var(--color-text-dim)' }}>
                            {item.sub}
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
