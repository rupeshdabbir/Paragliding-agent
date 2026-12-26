import { useState, useRef, useEffect, useCallback } from 'react';
import { Search, MapPin, X, Wind, Loader } from 'lucide-react';
import { formatSupportedWindDirections } from '../../../shared/pilotProfile.js';

export default function SiteSearch({ onSiteSelect, center, placeholder = 'Search PG Site...' }) {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState([]);
    const [activeIndex, setActiveIndex] = useState(-1);
    const [loading, setLoading] = useState(false);
    const [open, setOpen] = useState(false);
    const inputRef = useRef(null);
    const debounceRef = useRef(null);
    const abortRef = useRef(null);
    const centerRef = useRef(center);

    useEffect(() => {
        centerRef.current = center;
    }, [center]);

    const doSearch = useCallback(async (q) => {
        if (abortRef.current) abortRef.current.abort();
        if (q.length < 2) { setResults([]); setOpen(false); setLoading(false); return; }

        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
            let url = `/api/search?q=${encodeURIComponent(q)}&limit=8`;
            const currentCenter = centerRef.current;
            if (currentCenter && currentCenter.length === 2) {
                url += `&lat=${currentCenter[0]}&lng=${currentCenter[1]}`;
            }
            const res = await fetch(url, { signal: controller.signal });
            if (!res.ok) throw new Error(`Search failed (${res.status})`);
            const data = await res.json();
            setResults(data.results || []);
            setActiveIndex(-1);
            setOpen(true);
        } catch (err) {
            if (err.name === 'AbortError') return;
            console.error('Search error:', err);
        } finally {
            if (abortRef.current === controller) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        return () => {
            clearTimeout(debounceRef.current);
            if (abortRef.current) abortRef.current.abort();
        };
    }, []);

    const handleChange = (e) => {
        const val = e.target.value;
        setQuery(val);
        clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => doSearch(val), 200);
    };

    const handleSelect = (site) => {
        setQuery(site.name);
        setActiveIndex(-1);
        setOpen(false);
        onSiteSelect(site);
    };

    const handleKeyDown = (e) => {
        if (!open || results.length === 0) return;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prev) => (prev + 1) % results.length);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const target = results[activeIndex >= 0 ? activeIndex : 0];
            if (target) handleSelect(target);
        } else if (e.key === 'Escape') {
            setOpen(false);
        }
    };

    const handleClear = () => {
        setQuery('');
        setResults([]);
        setOpen(false);
        inputRef.current?.focus();
    };

    // Close dropdown on outside click
    useEffect(() => {
        const handler = (e) => {
            if (!inputRef.current?.closest('.site-search-wrapper')?.contains(e.target)) {
                setOpen(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    return (
        <div className="site-search-wrapper" style={{ position: 'relative', width: '100%' }}>
            {/* Input */}
            <div style={{
                display: 'flex', alignItems: 'center', gap: 8,
                background: 'var(--color-input-bg)', border: '1px solid var(--color-border-base)',
                borderRadius: 12, padding: '10px 14px',
                transition: 'border-color 0.2s ease',
                ...(open ? { borderColor: 'var(--color-border-glow)', boxShadow: '0 0 0 3px var(--color-sky-dim)' } : {}),
            }}>
                {loading
                    ? <Loader size={15} color="var(--color-sky)" style={{ animation: 'spin 0.8s linear infinite', flexShrink: 0 }} />
                    : <Search size={15} color="var(--color-text-dim)" style={{ flexShrink: 0 }} />
                }
                <input
                    ref={inputRef}
                    value={query}
                    onChange={handleChange}
                    onKeyDown={handleKeyDown}
                    onFocus={() => results.length > 0 && setOpen(true)}
                    placeholder={placeholder}
                    style={{
                        flex: 1, background: 'transparent', border: 'none', outline: 'none',
                        color: 'var(--color-text-primary)', fontFamily: 'var(--font-body)', fontSize: '0.88rem',
                    }}
                />
                {query && (
                    <button onClick={handleClear} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-dim)', padding: 2, display: 'flex' }}>
                        <X size={13} />
                    </button>
                )}
            </div>

            {/* Dropdown results */}
            {open && results.length > 0 && (
                <div style={{
                    position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 9999,
                    background: 'var(--color-surface-overlay)', backdropFilter: 'blur(20px)',
                    border: '1px solid var(--color-border-base)', borderRadius: 12,
                    maxHeight: 380, overflowY: 'auto',
                    boxShadow: 'var(--color-elevation-lg)',
                    animation: 'fade-up 0.2s ease',
                }}>
                    {results.map((site, i) => {
                        const windLabel = site.windArc
                            || (site.windDirectionsKnown !== false && site.windDirections
                                ? formatSupportedWindDirections(site.windDirections).replace(/\s*\(marginal\)/g, '')
                                : '');
                        return (
                            <button key={site.id || `${site.name}-${i}`} onClick={() => handleSelect(site)}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: 10,
                                    width: '100%', padding: '11px 14px', textAlign: 'left',
                                    background: activeIndex === i ? 'var(--color-sky-dim)' : 'transparent',
                                    border: 'none', cursor: 'pointer',
                                    borderBottom: i < results.length - 1 ? '1px solid var(--color-border-subtle)' : 'none',
                                    transition: 'background 0.15s ease', color: 'var(--color-text-primary)',
                                }}
                                onMouseEnter={() => setActiveIndex(i)}
                                onMouseLeave={() => setActiveIndex(-1)}
                            >
                                <div style={{
                                    width: 30, height: 30, borderRadius: 8, flexShrink: 0,
                                    background: 'var(--color-sky-dim)', border: '1px solid var(--color-border-glow)',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                }}>
                                    <Wind size={13} color="var(--color-sky)" />
                                </div>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                                        <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--color-text-heading)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>
                                            {site.name}
                                        </span>
                                        {windLabel && windLabel !== 'Not specified' && (
                                            <span style={{
                                                flexShrink: 0, fontSize: '0.64rem', fontWeight: 700,
                                                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.02em',
                                                padding: '1px 6px', borderRadius: 999,
                                                background: 'var(--color-rating-go-bg)',
                                                border: '1px solid var(--color-rating-go-border)',
                                                color: 'var(--color-go)',
                                            }}>
                                                {windLabel}
                                            </span>
                                        )}
                                    </div>
                                    <div style={{ fontSize: '0.71rem', color: 'var(--color-text-dim)', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {site.altitude > 0 && <span>{site.altitude.toLocaleString()}ft</span>}
                                        {site.verticalDropFt > 0 && <span>· Δ {site.verticalDropFt.toLocaleString()}ft</span>}
                                        {site.siteTypes?.ridgeSoaring && <span>· Ridge</span>}
                                        {site.siteTypes?.thermaling && <span>· Thermals</span>}
                                        {site.region && <span>· {site.region}</span>}
                                    </div>
                                </div>
                                <MapPin size={12} color="var(--color-text-faint)" style={{ flexShrink: 0 }} />
                            </button>
                        );
                    })}
                </div>
            )}

            {/* No results */}
            {open && !loading && results.length === 0 && query.length >= 2 && (
                <div style={{
                    position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 9999,
                    background: 'var(--color-surface-overlay)', backdropFilter: 'blur(20px)',
                    border: '1px solid var(--color-border-base)', borderRadius: 12,
                    padding: '14px', textAlign: 'center',
                    fontSize: '0.82rem', color: 'var(--color-text-dim)',
                }}>
                    No sites found for "{query}"
                </div>
            )}
        </div>
    );
}
