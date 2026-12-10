import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
  detail: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = {
    hasError: false,
    message: '',
    detail: '',
  };

  static getDerivedStateFromError(error: Error): State {
    let message = 'Something went wrong while syncing with NotePad.';
    let detail = error.message || '';

    try {
      const parsed = JSON.parse(error.message);
      if (parsed && parsed.operationType && parsed.error) {
        if (String(parsed.error).toLowerCase().includes('quota')) {
          message =
            'Daily database quota has been reached. Quota resets at midnight Pacific time.';
        } else if (String(parsed.error).toLowerCase().includes('permission')) {
          message = `Access denied for ${parsed.operationType} on ${parsed.path || 'resource'}. Verify your account permissions or vehicle pairing.`;
        } else {
          message = parsed.error;
        }
        detail = `Operation: ${parsed.operationType} · Path: ${parsed.path ?? 'n/a'}`;
      }
    } catch {
      // Plain error message
    }

    return { hasError: true, message, detail };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('App ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm">
          <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Application Error
            </h2>
          </div>
          <p className="mt-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            {this.state.message}
          </p>
          {this.state.detail && (
            <p className="mt-2 font-mono text-xs text-slate-500 dark:text-slate-400 break-all">
              {this.state.detail}
            </p>
          )}
          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '', detail: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0F2557] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#163473] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4" />
              Reload App
            </button>
          </div>
        </div>
      </div>
    );
  }
}
