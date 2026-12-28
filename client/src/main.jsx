import React, { useEffect, useRef } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import App from './App.jsx';
import UpdateToast, { registerUpdateChecker } from './components/UpdateToast.jsx';
import './index.css';
import { initAnalytics } from './utils/analytics.js';

initAnalytics();

const UPDATE_THROTTLE_MS = 30 * 1000;
const UPDATE_POLL_INTERVAL_MS = 3 * 60 * 1000;

function AppWithSW() {
    const registrationRef = useRef(null);
    const lastCheckAtRef = useRef(0);

    const runSwUpdateCheck = useRef(async (force = false) => {
        const reg = registrationRef.current;
        if (!reg) return { status: 'unsupported' };

        const now = Date.now();
        if (!force && now - lastCheckAtRef.current < UPDATE_THROTTLE_MS) {
            return { status: 'throttled' };
        }
        lastCheckAtRef.current = now;

        try {
            await reg.update();
            return { status: 'checked', hasWaiting: Boolean(reg.waiting) };
        } catch {
            return { status: 'error' };
        }
    });

    const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW({
        onRegisteredSW(_swUrl, r) {
            if (!r) return;
            registrationRef.current = r;
            lastCheckAtRef.current = Date.now();
            registerUpdateChecker(() => runSwUpdateCheck.current(true));
        },
        onRegistered(r) {
            if (!r) return;
            registrationRef.current = r;
            lastCheckAtRef.current = Date.now();
            registerUpdateChecker(() => runSwUpdateCheck.current(true));
        },
    });

    useEffect(() => {
        registerUpdateChecker(() => runSwUpdateCheck.current(true));

        const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
                runSwUpdateCheck.current(false);
            }
        };
        const handleFocus = () => runSwUpdateCheck.current(false);
        const handleOnline = () => runSwUpdateCheck.current(false);

        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('focus', handleFocus);
        window.addEventListener('online', handleOnline);

        const intervalId = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                runSwUpdateCheck.current(false);
            }
        }, UPDATE_POLL_INTERVAL_MS);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('focus', handleFocus);
            window.removeEventListener('online', handleOnline);
            window.clearInterval(intervalId);
        };
    }, []);

    return (
        <>
            <BrowserRouter>
                <App />
            </BrowserRouter>
            <UpdateToast needRefresh={needRefresh} updateServiceWorker={updateServiceWorker} />
        </>
    );
}

ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
        <AppWithSW />
    </React.StrictMode>
);
