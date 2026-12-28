import { useState } from 'react';
import ChatPanel from '../components/ChatPanel.jsx';
import { useChat } from '../hooks/useChat.js';
import { useGeolocation } from '../hooks/useGeolocation.js';
import { usePilotProfile } from '../hooks/usePilotProfile.js';
import { useAppConfig } from '../context/AppConfigContext.jsx';

export default function Chat() {
    const { messages, loading, thinkingStep, sendMessage, stopStreaming, clearMessages } = useChat();
    const [input, setInput] = useState('');
    const [useLocation, setUseLocation] = useState(false);
    const { location, loading: locLoading, requestLocation } = useGeolocation();
    const { hasProfile, summary: profileSummary } = usePilotProfile();
    const { hasServerOrUserAi, activeEngineLabel, openSettings, openProfile } = useAppConfig();

    const handleSend = async () => {
        if (!input.trim() || loading) return;
        const text = input.trim();
        setInput('');
        await sendMessage(text, useLocation && location ? location : null);
    };

    const handleLocationToggle = () => {
        if (!useLocation && !location) requestLocation();
        setUseLocation((v) => !v);
    };

    return (
        <div style={{
            display: 'flex', flexDirection: 'column', height: '100vh',
            background: 'radial-gradient(ellipse at 30% -10%, var(--color-hero-glow) 0%, var(--color-bg) 55%)',
            paddingTop: 'var(--navbar-height)',
            position: 'relative',
        }}>
            <ChatPanel
                variant="page"
                messages={messages}
                loading={loading}
                thinkingStep={thinkingStep}
                input={input}
                setInput={setInput}
                onSend={handleSend}
                onStop={stopStreaming}
                onClear={clearMessages}
                hasKey={hasServerOrUserAi}
                onOpenSettings={openSettings}
                shareLocation={useLocation}
                onToggleLocation={handleLocationToggle}
                locationLoading={locLoading}
                effectiveLocation={location}
                hasProfile={hasProfile}
                profileSummary={profileSummary}
                onOpenProfile={openProfile}
                activeEngineLabel={activeEngineLabel}
                autoFocus
            />
        </div>
    );
}
