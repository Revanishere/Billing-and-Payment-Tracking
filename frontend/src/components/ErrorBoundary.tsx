import React from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="setup-shell">
          <div className="setup-card">
            <span className="badge badge-info">Application Recovery</span>
            <h1 style={{ marginTop: 8 }}>Something prevented the page from loading</h1>
            <div className="alert alert-error" style={{ marginTop: 12 }}>
              {this.state.error.message}
            </div>
            <p className="muted" style={{ marginTop: 12 }}>
              If you recently edited <code>frontend/.env</code>, verify that <code>VITE_SUPABASE_URL</code> starts with{' '}
              <code>https://</code> and restart <code>npm run dev</code>.
            </p>
            <div className="form-actions" style={{ marginTop: 16 }}>
              <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
