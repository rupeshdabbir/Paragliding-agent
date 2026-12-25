import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, errorMessage: '' };
    }

    static getDerivedStateFromError(error) {
        return {
            hasError: true,
            errorMessage: error?.message || 'An unexpected rendering error occurred.',
        };
    }

    componentDidCatch(error, errorInfo) {
        console.error('[ErrorBoundary] Uncaught UI error:', error, errorInfo);
    }

    handleReset = () => {
        this.setState({ hasError: false, errorMessage: '' });
        if (this.props.onReset) {
            this.props.onReset();
        } else {
            window.location.reload();
        }
    };

    render() {
        if (!this.state.hasError) {
            return this.props.children;
        }

        return (
            <div style={{
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                background: 'var(--color-bg)',
                color: 'var(--color-text-primary)',
            }}>
                <div className="glass" style={{ maxWidth: 440, width: '100%', padding: 28, textAlign: 'center' }}>
                    <div style={{
                        width: 48, height: 48, borderRadius: 14, margin: '0 auto 16px',
                        background: 'var(--color-no-go-dim)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                        <AlertTriangle size={24} color="var(--color-no-go)" />
                    </div>
                    <h2 style={{ fontSize: '1.2rem', fontWeight: 700, color: 'var(--color-text-heading)', marginBottom: 8 }}>
                        Something went off course
                    </h2>
                    <p style={{ fontSize: '0.86rem', color: 'var(--color-text-muted)', marginBottom: 20, lineHeight: 1.55 }}>
                        {this.state.errorMessage}
                    </p>
                    <button onClick={this.handleReset} className="btn btn-primary" style={{ justifyContent: 'center' }}>
                        <RefreshCw size={15} /> Reload SkyPilot
                    </button>
                </div>
            </div>
        );
    }
}
