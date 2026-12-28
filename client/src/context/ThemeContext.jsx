import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';

const ThemeContext = createContext(null);
const STORAGE_KEY = 'skypilot_theme';

function readInitialTheme() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored === 'light' || stored === 'dark') return stored;
    } catch {
        // Ignore storage restrictions
    }
    // Stratosphere Dusk (Dark) is the canonical first-visit default
    return 'dark';
}

export function ThemeProvider({ children }) {
    const [theme, setThemeState] = useState(readInitialTheme);

    useEffect(() => {
        const root = document.documentElement;
        root.setAttribute('data-theme', theme);
        root.style.colorScheme = theme;

        const metaTheme = document.querySelector('meta[name="theme-color"]');
        if (metaTheme) {
            metaTheme.setAttribute('content', theme === 'dark' ? '#070b16' : '#f2f5fb');
        }

        try {
            localStorage.setItem(STORAGE_KEY, theme);
        } catch {
            // Ignore storage quota errors
        }
    }, [theme]);

    const setTheme = useCallback((next) => {
        if (next === 'dark' || next === 'light') {
            setThemeState(next);
        }
    }, []);

    const toggleTheme = useCallback(() => {
        setThemeState((t) => (t === 'dark' ? 'light' : 'dark'));
    }, []);

    const value = useMemo(
        () => ({
            theme,
            setTheme,
            toggleTheme,
            isDark: theme === 'dark',
        }),
        [theme, setTheme, toggleTheme]
    );

    return (
        <ThemeContext.Provider value={value}>
            {children}
        </ThemeContext.Provider>
    );
}

export const useTheme = () => {
    const ctx = useContext(ThemeContext);
    if (!ctx) {
        return { theme: 'dark', setTheme: () => {}, toggleTheme: () => {}, isDark: true };
    }
    return ctx;
};
