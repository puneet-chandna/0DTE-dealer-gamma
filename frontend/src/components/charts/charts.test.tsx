/**
 * Chart Components Tests
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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

  it('shows both sides, the score out of 100 and how many contracts jumped', () => {
    render(<MomentumGauge data={{ ...state, event_count: 3 }} />);
    expect(screen.getByText('Squeeze score').nextSibling).toHaveTextContent('70 / 100');
    expect(screen.getByText('Contracts that jumped').nextSibling).toHaveTextContent('3');
    expect(screen.getByRole('img')).toHaveAccessibleName('Calls lead. Calls 1.20, puts 0.40');
  });

  it('reads a legacy payload without a score as zero, never NaN', () => {
    render(<MomentumGauge data={JSON.parse('{"call_intensity":1.2,"put_intensity":0.4,"net_toxicity":0.8,"squeeze_probability":0.9}')} />);
    expect(screen.getByText('0 / 100')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('NaN');
  });

  it('keeps the needle upright for activity that rounds to nothing', () => {
    const { container } = render(<MomentumGauge data={{ ...state, call_intensity: 0.002, put_intensity: 0 }} />);
    expect(container.querySelector<SVGGElement>('.needle')!.style.transform).toBe('rotate(0deg)');
    expect(screen.getByRole('img')).toHaveAccessibleName(/^even/i);
  });

  it('leans as soon as one side prints more than zero', () => {
    render(<MomentumGauge data={{ ...state, call_intensity: 0.009, put_intensity: 0 }} />);
    expect(screen.getByRole('img')).toHaveAccessibleName(/^calls lead/i);
  });

  it('follows new captures again after the chosen one leaves the history', () => {
    const at = (second: number) => ({ time: Date.UTC(2026, 9, 16, 19, 30, second), calls: second / 10, puts: 0, squeeze: 0 });
    const { container, rerender } = render(<MomentumGauge data={state} history={[at(1), at(2)]} />);
    const readout = () => container.querySelector('.readout')!;
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'Home' });
    expect(readout()).not.toHaveTextContent('Latest');
    rerender(<MomentumGauge data={state} history={[at(0)]} />);
    rerender(<MomentumGauge data={state} history={[at(0), at(1), at(3)]} />);
    expect(readout()).toHaveTextContent('Latest, 3:30:03 PM');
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
