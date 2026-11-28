import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected terminal error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('YantraVoice ErrorBoundary caught:', error, info);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] dark:bg-[#0B1120] p-6">
          <div className="max-w-lg w-full bg-white dark:bg-[#111827] border border-[#E2E8F0] dark:border-[#1E293B] rounded-xl p-8 space-y-5">
            <div className="flex items-center gap-3 text-[#DC2626]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h1 className="text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Terminal Session Interrupted
              </h1>
            </div>
            <p className="text-sm text-[#475569] dark:text-[#94A3B8] leading-relaxed">
              The industrial terminal encountered a runtime or persistence error. No pending work order
              was silently discarded.
            </p>
            <pre className="text-xs font-mono bg-[#F8FAFC] dark:bg-[#0B1120] border border-[#E2E8F0] dark:border-[#1E293B] rounded-lg p-3 overflow-x-auto text-[#0F172A] dark:text-[#E2E8F0] whitespace-pre-wrap break-words">
              {this.state.errorMessage}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="h-12 px-5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-medium text-sm inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Plant Terminal
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
