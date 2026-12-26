import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  sectionName: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-6 bg-[#0E0E13] border border-rose-500/30 text-center gap-3">
          <AlertTriangle className="w-6 h-6 text-rose-400" />
          <div className="space-y-1">
            <h3 className="text-[13px] font-semibold text-[#F4F4F6]">
              {this.props.sectionName} encountered a media error
            </h3>
            <p className="text-[11.5px] text-[#8E8E9B] max-w-md">{this.state.message}</p>
          </div>
          <button
            type="button"
            onClick={() => this.setState({ hasError: false, message: '' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#B4FF39] text-[#0B0B0D] text-[12px] font-semibold cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Recover {this.props.sectionName}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
