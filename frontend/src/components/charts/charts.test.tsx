/**
 * Chart Components Tests
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChartErrorBoundary } from './ChartErrorBoundary';
import { TechnicalOverlayChart } from './TechnicalOverlayChart';

describe('ChartErrorBoundary', () => {
  it('renders children when no error', () => {
    render(
      <ChartErrorBoundary>
        <div>Chart Content</div>
      </ChartErrorBoundary>
    );
    expect(screen.getByText('Chart Content')).toBeInTheDocument();
  });

  it('renders fallback when provided and error occurs', () => {
    const ThrowError = () => {
      throw new Error('Test error');
    };
    
    // Suppress console.error for this test
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    
    render(
      <ChartErrorBoundary fallback={<div>Custom Fallback</div>}>
        <ThrowError />
      </ChartErrorBoundary>
    );
    
    expect(screen.getByText('Custom Fallback')).toBeInTheDocument();
    consoleSpy.mockRestore();
  });

  it('renders default error UI with chart name', () => {
    const ThrowError = () => {
      throw new Error('Test error');
    };
    
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    
    render(
      <ChartErrorBoundary chartName="GEX Bar Chart">
        <ThrowError />
      </ChartErrorBoundary>
    );
    
    expect(screen.getByText('GEX Bar Chart could not be drawn')).toBeInTheDocument();
    expect(screen.getByRole('button')).toBeInTheDocument();
    consoleSpy.mockRestore();
  });
});

describe('TechnicalOverlayChart', () => {
  it('shows an explicit insufficient-history message when indicators cannot be computed yet', () => {
    render(
      <TechnicalOverlayChart
        data={[
          {
            timestamp: '2026-03-23T10:30:00.000Z',
            close: 5900,
            atr: null,
            rsi: null,
            bb_upper: null,
            bb_mid: null,
            bb_lower: null,
          },
        ]}
        indicators={['ATR', 'RSI', 'BBANDS']}
      />
    );

    expect(
      screen.getByText(/more observations are needed before atr, rsi, and bollinger bands can be plotted/i)
    ).toBeInTheDocument();
  });
});
