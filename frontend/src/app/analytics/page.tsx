'use client';

import { useState, type ReactNode } from 'react';
import { ChartErrorBoundary, IVSkewChart, IVSurfaceChart, TechnicalOverlayChart } from '@/components/charts';
import { DataContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { useIVSurface, useRiskFreeRate, useTechnicalIndicators } from '@/hooks/useAnalyticsData';
import { useUIStore } from '@/stores/uiStore';
import { PROVIDER_FEATURES } from '@/types';

const SYMBOLS = ['SPY', 'QQQ', 'IWM'] as const;
const PERIODS = ['5d', '1mo', '3mo', '6mo', '1y'] as const;
const INTERVALS = ['1h', '1d', '1wk'] as const;
const BAND_BARS = 20;

function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly T[]; value: T; onChange: (value: T) => void }) {
  return <div role="group" aria-label={label} className="seg">
    {options.map((option) => <button type="button" key={option} aria-pressed={value === option} onClick={() => onChange(option)}>{option}</button>)}
  </div>;
}

const Fill = ({ children }: { children: ReactNode }) => <div className="chart-fill"><div className="inner">{children}</div></div>;

export default function AnalyticsPage() {
  const [symbol, setSymbol] = useState<(typeof SYMBOLS)[number]>('SPY');
  // Three months of daily bars, because Bollinger bands need 20 before they start.
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('3mo');
  const [interval, setInterval] = useState<(typeof INTERVALS)[number]>('1d');
  const { selectedProvider } = useUIStore();
  const features = PROVIDER_FEATURES[selectedProvider as keyof typeof PROVIDER_FEATURES] ?? PROVIDER_FEATURES.yfinance;
  const iv = useIVSurface(symbol, features.supportsIvSurface);
  const history = useTechnicalIndicators(symbol, period, interval, 'ATR,RSI,BBANDS');
  const { data: rate } = useRiskFreeRate();
  // After a failed refresh the old numbers are not shown as if they were current.
  const smile = iv.error ? undefined : iv.data;
  const prices = history.error ? undefined : history.data;

  const ivPane = (title: string, chart: ReactNode) => <Fill><ChartErrorBoundary chartName={title}>
    {!features.supportsIvSurface ? <EmptyState title={`${features.displayName} has no volatility data`} reason="Choose another provider at the top." />
      : iv.error ? <EmptyState title="Implied volatility is unavailable" reason={iv.error.message} onRetry={() => void iv.refetch()} />
      : iv.isLoading ? <EmptyState title="Loading option prices" /> : chart}
  </ChartErrorBoundary></Fill>;

  return <>
    <div className="page-bar">
      <h1>Analytics</h1>
      <Choice label="Symbol" options={SYMBOLS} value={symbol} onChange={setSymbol} />
      {smile && <DataContext provenance={smile.provenance} />}
      {rate && <span className="muted end">Risk-free rate {rate.rate_pct.toFixed(2)}%, {rate.is_fallback ? 'a default, because FRED did not answer' : `from ${rate.source}`}</span>}
    </div>
    <div className="panes analytics">
      <section className="pane">
        <div className="pane-head"><h2>Volatility smile</h2><span className="legend"><i className="diamond" style={{ background: 'var(--neg)' }} />Puts below spot</span><span className="legend"><i style={{ background: 'var(--pos)' }} />Calls above</span>
          {smile && smile.count > 0 && <span className="muted end">{smile.count} contracts, {symbol} at {smile.spot_price.toFixed(2)}</span>}</div>
        {ivPane('The smile', <IVSurfaceChart data={smile?.surface ?? []} />)}
      </section>
      <section className="pane">
        <div className="pane-head"><h2>Price of a fall against a rise</h2><span className="muted">Put minus call volatility at the same distance, in points</span></div>
        {ivPane('The skew', <IVSkewChart data={smile?.surface ?? []} />)}
      </section>
      <section className="pane wide">
        <div className="pane-head"><h2>{symbol} price history</h2>
          <Choice label="Period" options={PERIODS} value={period} onChange={setPeriod} />
          <Choice label="Bar" options={INTERVALS} value={interval} onChange={setInterval} />
          {prices && <div className="end"><DataContext provenance={prices.provenance} /></div>}
        </div>
        {prices && prices.count > 0 && prices.count < BAND_BARS && <p className="notice small">Only {prices.count} bars here. Bollinger bands need {BAND_BARS}, so choose a longer period or a shorter bar.</p>}
        <Fill><ChartErrorBoundary chartName="The price history">
          {history.error ? <EmptyState title={`No ${symbol} history for ${period} of ${interval} bars`} reason={history.error.message} onRetry={() => void history.refetch()} />
            : history.isLoading ? <EmptyState title="Loading price history" />
            : <TechnicalOverlayChart data={prices?.data ?? []} indicators={prices?.indicators ?? ['ATR', 'RSI', 'BBANDS']} />}
        </ChartErrorBoundary></Fill>
      </section>
    </div>
  </>;
}
