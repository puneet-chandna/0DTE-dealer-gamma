'use client';

import { useState, type ReactNode } from 'react';
import { ChartErrorBoundary, IVSkewChart, IVSurfaceChart, TechnicalOverlayChart } from '@/components/charts';
import { DataContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { Hint, HintOver } from '@/components/ui/Hint';
import { useIVSurface, useRiskFreeRate, useTechnicalIndicators } from '@/hooks/useAnalyticsData';
import { distance, priceNote, skewNote, smileNote } from '@/lib/analyticsNotes';
import { GLOSSARY, type Explanation } from '@/lib/glossary';
import { impliedMove, nearestStrike, samePlace, sidesAt, smile as readSmile } from '@/lib/smile';
import { useAnalyticsView, type Layers } from '@/stores/analyticsViewStore';
import { useUIStore } from '@/stores/uiStore';
import { PROVIDER_FEATURES, type IVSurfacePoint } from '@/types';
import { KeyNumbers, Meanings } from './KeyNumbers';
import './analytics.css';

const SYMBOLS = ['SPY', 'QQQ', 'IWM'] as const;
const PERIODS = ['5d', '1mo', '3mo', '6mo', '1y'] as const;
const INTERVALS = ['1h', '1d', '1wk'] as const;
const INDICATORS = 'ATR,RSI,BBANDS';
const BAND_BARS = 20;
const LAYERS: { name: keyof Layers; label: string; colour: string; about: Explanation }[] = [
  { name: 'bands', label: 'Bollinger bands', colour: 'var(--band)', about: GLOSSARY.bands },
  { name: 'moves', label: 'Changes', colour: 'var(--plus)', about: GLOSSARY.changes },
  { name: 'rsi', label: 'RSI', colour: 'var(--violet)', about: GLOSSARY.rsi },
  { name: 'atr', label: 'ATR', colour: 'var(--mint)', about: GLOSSARY.atr },
];

function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly T[]; value: T; onChange: (value: T) => void }) {
  return <div role="group" aria-label={label} className="seg">
    {options.map((option) => <button type="button" key={option} aria-pressed={value === option} onClick={() => onChange(option)}>{option}</button>)}
  </div>;
}

function LayerToggles() {
  const { layers, toggle } = useAnalyticsView();
  return <div role="group" aria-label="Show on the chart" className="layers end">
    {LAYERS.map(({ name, label, colour, about }) => <HintOver key={name} about={about}><button type="button" className="btn quiet" aria-pressed={layers[name]} onClick={() => toggle(name)}><i style={{ '--key': colour } as React.CSSProperties} />{label}</button></HintOver>)}
  </div>;
}

const Fill = ({ children }: { children: ReactNode }) => <div className="chart-fill"><div className="inner">{children}</div></div>;
const Loading = ({ children }: { children: string }) => <div className="loading" role="status"><span>{children}</span></div>;

/** What the pointer is on in the smile, and what an equal move the other way is priced at. */
function SmileReadout({ surface, at }: { surface: IVSurfacePoint[]; at: number }) {
  const { puts, calls } = readSmile(surface);
  const here = (item: { moneyness: number }) => samePlace(item.moneyness, at);
  if (samePlace(at, 0)) {
    // A put and a call can both stand exactly at the price, so neither is left out.
    const both = ([['put', puts.find(here)], ['call', calls.find(here)]] as const).flatMap(([side, item]) => (item ? [{ side, item }] : []));
    return both.length ? <><b>{both[0].item.strike}</b>, at the price: {both.map(({ side, item }, index) => <span key={side}>{index > 0 && ', '}{side} <b>{item.iv.toFixed(1)}%</b> priced <b>{item.price.toFixed(2)}</b></span>)}.</> : null;
  }
  const point = (at < 0 ? puts : calls).find(here);
  const { put, call } = sidesAt(surface, Math.abs(at));
  if (!point) return null;
  const other = at < 0 ? call : put;
  return <><b>{point.strike} {at < 0 ? 'put' : 'call'}</b>, {(Math.abs(at) * 100).toFixed(2)}% {at < 0 ? 'below' : 'above'}: <b>{point.iv.toFixed(1)}%</b>, priced <b>{point.price.toFixed(2)}</b>.{other !== null && <> Equal {at < 0 ? 'rise' : 'fall'} <b>{other.toFixed(1)}%</b>.</>}</>;
}

function SkewReadout({ surface, at }: { surface: IVSurfacePoint[]; at: number }) {
  const { put, call, skew } = sidesAt(surface, Math.abs(at));
  if (put === null || call === null || skew === null) return <>No strike that far on the other side to compare.</>;
  return <>At {distance(at)}, {skew < 0 ? 'rises' : 'falls'} cost <b>{Math.abs(skew).toFixed(1)}</b> points more: <b>{put.toFixed(1)}%</b> down, <b>{call.toFixed(1)}%</b> up.</>;
}

export default function AnalyticsPage() {
  const [symbol, setSymbol] = useState<(typeof SYMBOLS)[number]>('SPY');
  // Three months of daily bars, because Bollinger bands need 20 before they start.
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('3mo');
  const [interval, setInterval] = useState<(typeof INTERVALS)[number]>('1d');
  // One distance from spot, shared by the smile and the skew so both show the same place.
  const [pointed, setAt] = useState<number | null>(null);
  const layers = useAnalyticsView((state) => state.layers);
  const { selectedProvider, demoModeEnabled } = useUIStore();
  const features = PROVIDER_FEATURES[selectedProvider as keyof typeof PROVIDER_FEATURES] ?? PROVIDER_FEATURES.yfinance;
  const iv = useIVSurface(symbol, features.supportsIvSurface);
  const history = useTechnicalIndicators(symbol, period, interval, INDICATORS);
  // Realised volatility is always counted in days, whatever bar is on screen.
  const needsDays = interval !== '1d' || period === '5d';
  const days = useTechnicalIndicators(symbol, '3mo', '1d', INDICATORS, needsDays);
  const { data: rate } = useRiskFreeRate();
  // After a failed refresh the old numbers are not shown as if they were current.
  const smile = iv.error ? undefined : iv.data;
  const prices = history.error ? undefined : history.data;
  const daily = needsDays ? (days.error ? undefined : days.data) : prices;
  const surface = smile?.surface;
  const at = pointed === null || !surface ? null : nearestStrike(surface, pointed);

  const ivPane = (title: string, chart: ReactNode) => <Fill><ChartErrorBoundary chartName={title}>
    {!features.supportsIvSurface ? <EmptyState title={`${features.displayName} has no volatility data`} reason="Choose another provider at the top." />
      : iv.error ? <EmptyState title="Implied volatility is unavailable" reason={iv.error.message} onRetry={() => void iv.refetch()} />
      : iv.isLoading ? <Loading>Loading option prices</Loading> : chart}
  </ChartErrorBoundary></Fill>;

  return <div className="analytics-page">
    <div className="page-bar">
      <h1>Analytics</h1>
      <Choice label="Symbol" options={SYMBOLS} value={symbol} onChange={setSymbol} />
      {smile && <DataContext provenance={smile.provenance} />}
      <div className="bar-end end">
        {rate && <span className="muted"><Hint about={GLOSSARY.riskFreeRate}>Risk-free rate</Hint> {rate.rate_pct.toFixed(2)}%{rate.is_fallback ? ', a default, because FRED did not answer' : <span className="roomy">, from {rate.source}</span>}</span>}
        <Meanings />
      </div>
    </div>
    {/* Choosing something else is not a change in the market, so the row starts again without a beat. */}
    <KeyNumbers key={`${symbol} ${period} ${interval} ${selectedProvider} ${demoModeEnabled}`} surface={surface} spot={smile?.spot_price} prices={prices?.data} dailyCloses={daily?.data?.map((point) => point.close)} period={period} />
    <div className="panes board">
      <section className="pane history" aria-label={`${symbol} price history`}>
        <div className="pane-head"><h2><Hint about={GLOSSARY.priceHistory}>{symbol}<span className="roomy"> price history</span></Hint></h2>
          <Choice label="Period" options={PERIODS} value={period} onChange={setPeriod} />
          <Choice label="Bar" options={INTERVALS} value={interval} onChange={setInterval} />
          <LayerToggles />
        </div>
        {prices && prices.count > 0 && prices.count < BAND_BARS
          ? <p className="note notice">Only {prices.count} bars here. Bollinger bands need {BAND_BARS}, so choose a longer period or a shorter bar.</p>
          : <p className="note">{prices && priceNote(prices.data, period)}</p>}
        <Fill><ChartErrorBoundary chartName="The price history">
          {history.error ? <EmptyState title={`No ${symbol} history for ${period} of ${interval} bars`} reason={history.error.message} onRetry={() => void history.refetch()} />
            : history.isLoading ? <Loading>Loading price history</Loading>
            : <TechnicalOverlayChart data={prices?.data ?? []} indicators={prices?.indicators ?? ['ATR', 'RSI', 'BBANDS']} layers={layers} label={`${symbol} price history`} />}
        </ChartErrorBoundary></Fill>
        <div className="foot">{prices && <DataContext provenance={prices.provenance} />}</div>
      </section>
      <section className="pane" aria-label="Volatility smile">
        <div className="pane-head"><h2><Hint about={GLOSSARY.smile}>Volatility smile</Hint></h2><span className="legend"><i className="diamond" style={{ background: 'var(--neg)' }} />Puts</span><span className="legend"><i style={{ background: 'var(--pos)' }} />Calls</span>
          {smile && smile.count > 0 && <span className="muted end"><span className="roomy">{smile.count} contracts, </span>{symbol} at {smile.spot_price.toFixed(2)}</span>}</div>
        <p className="note">{surface && (at === null ? smileNote(surface) : <SmileReadout surface={surface} at={at} />)}</p>
        {ivPane('The smile', <IVSurfaceChart data={surface ?? []} spot={smile?.spot_price} move={smile && impliedMove(smile.surface, smile.spot_price)} at={at} onAt={setAt} />)}
      </section>
      <section className="pane" aria-label="Price of a fall against a rise">
        <div className="pane-head"><h2><Hint about={GLOSSARY.skew}>Price of a fall against a rise</Hint></h2><span className="muted end">Points of volatility</span></div>
        <p className="note">{surface && (at === null ? skewNote(surface) : <SkewReadout surface={surface} at={at} />)}</p>
        {ivPane('The skew', <IVSkewChart data={surface ?? []} at={at} onAt={setAt} />)}
      </section>
    </div>
  </div>;
}
