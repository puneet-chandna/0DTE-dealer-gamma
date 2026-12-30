/**
 * Chart Components Tests
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ChartErrorBoundary } from './ChartErrorBoundary';
import { MomentumGauge } from './MomentumGauge';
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

describe('MomentumGauge', () => {
  const state = { call_intensity: 1.2, put_intensity: 0.4, net_toxicity: 0.8, squeeze_score: 0.7, baseline_ready: true };

  it('shows the score out of 100 and says it is not a probability', () => {
    render(<MomentumGauge data={{ ...state, confidence_score: 0.92, provider_mode: 'tradier_rich', event_count: 3 }} />);
    expect(screen.getByText('Squeeze score').nextSibling).toHaveTextContent('70 / 100');
    expect(screen.getByText('Heuristic confidence').nextSibling).toHaveTextContent('92 / 100');
    expect(screen.getByText(/3 contracts changed.*changes are not trades.*from tradier volume.*not a probability/i)).toBeInTheDocument();
  });

  it('reads a legacy payload without a score as zero, never NaN', () => {
    render(<MomentumGauge data={JSON.parse('{"call_intensity":1.2,"put_intensity":0.4,"net_toxicity":0.8,"squeeze_probability":0.9}')} />);
    expect(screen.getByText('0 / 100')).toBeInTheDocument();
    expect(screen.getByText('unavailable')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('NaN');
  });

  it.each([false, undefined])('says it is still building a baseline when baseline_ready is %s', (baseline_ready) => {
    render(<MomentumGauge data={{ ...state, baseline_ready, provider_mode: 'yfinance_proxy' }} />);
    expect(screen.getByText(/building a baseline.*from yahoo volume/i)).toBeInTheDocument();
  });

  it('does not draw full bars for activity that rounds to nothing', () => {
    const { container } = render(<MomentumGauge data={{ ...state, call_intensity: 0.002, put_intensity: 0 }} />);
    const [calls] = container.querySelectorAll<HTMLElement>('.track > i');
    expect(parseFloat(calls.style.width)).toBeLessThan(5);
  });

  it('draws nothing without data', () => {
    expect(render(<MomentumGauge />).container).toBeEmptyDOMElement();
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
