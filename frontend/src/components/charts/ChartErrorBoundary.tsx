'use client';

import { Component, type ReactNode } from 'react';

interface ChartErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode;
  chartName?: string;
  onReset?: () => void;
}

/** Keeps one broken chart from taking the page down with it. */
export class ChartErrorBoundary extends Component<ChartErrorBoundaryProps, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('Chart rendering error:', error, errorInfo);
  }

  handleReset = (): void => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    return <div className="empty" role="alert">
      <strong>{this.props.chartName ?? 'This chart'} could not be drawn</strong>
      <p>{error.message}</p>
      <button type="button" className="btn" onClick={this.handleReset}>Try again</button>
    </div>;
  }
}
