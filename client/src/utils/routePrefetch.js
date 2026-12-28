/**
 * Zero-Latency Route Chunk Prefetcher (`routePrefetch.js`)
 *
 * Shared dynamic import loaders used by `App.jsx` (`React.lazy`) and hovered/focused
 * navigation controls (`TopCommandDock`, CTAs) so clicking a route renders in 0ms
 * with zero lazy-load fallback flash.
 */

export const loadMapView = () => import('../pages/MapView.jsx');
export const loadDashboardPage = () => import('../pages/DashboardPage.jsx');
export const loadBriefPage = () => import('../pages/BriefPage.jsx');
export const loadSpotPage = () => import('../pages/SpotPage.jsx');
export const loadChatPage = () => import('../pages/ChatPage.jsx');
export const loadWelcomePage = () => import('../pages/WelcomePage.jsx');

const prefetched = new Set();

function resolveRouteKey(path = '/') {
    const clean = String(path || '/').split('?')[0].split('#')[0];
    if (clean === '/' || clean === '') return '/';
    if (clean.startsWith('/dashboard')) return '/dashboard';
    if (clean.startsWith('/brief')) return '/brief';
    if (clean.startsWith('/spot')) return '/spot';
    if (clean.startsWith('/chat')) return '/chat';
    if (clean.startsWith('/welcome')) return '/welcome';
    return null;
}

const ROUTE_LOADERS = {
    '/': loadMapView,
    '/dashboard': loadDashboardPage,
    '/brief': loadBriefPage,
    '/spot': loadSpotPage,
    '/chat': loadChatPage,
    '/welcome': loadWelcomePage,
};

/**
 * Trigger a one-time background chunk preload for the given route path.
 * Safe to call repeatedly on `onMouseEnter` / `onFocus`.
 */
export function prefetchRoute(path) {
    const key = resolveRouteKey(path);
    if (!key || prefetched.has(key)) return;
    const loader = ROUTE_LOADERS[key];
    if (!loader) return;
    prefetched.add(key);
    Promise.resolve()
        .then(() => loader())
        .catch(() => {
            // Allow retry if a transient offline error occurred
            prefetched.delete(key);
        });
}
