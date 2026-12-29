'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChartErrorBoundary, EquityCurveChart } from '@/components/charts';
import { DataContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { useVectorbtBacktest } from '@/hooks/useAnalyticsData';
import { levelsInside, neverReached } from '@/lib/backtestLevels';
import { formatGEX, formatMarketTimestamp, getCurrentTradingDateString, isFutureMarketDate } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import type { VectorBTBacktestResult } from '@/types';

interface BacktestParams {
  start_date: string;
  end_date: string;
  entry_threshold: number;
  exit_threshold: number;
  initial_cash: number;
  fees: number;
  slippage: number;
  position_size: number;
  execution_delay_bars: number;
}

/** Each number is typed in the unit people think in, and sent in the unit the API takes. */
const NUMBERS = [
  { key: 'entry_threshold', label: 'Buy below ($B)', scale: 1e-9, step: 'any' },
  { key: 'exit_threshold', label: 'Sell above ($B)', scale: 1e-9, step: 'any' },
  { key: 'initial_cash', label: 'Starting cash ($)', scale: 1, min: 1, step: 'any' },
  { key: 'position_size', label: 'Cash per trade (%)', scale: 100, min: 1, max: 100, step: 'any' },
  { key: 'fees', label: 'Fee (%)', scale: 100, min: 0, max: 99, step: 'any' },
  { key: 'slippage', label: 'Slippage (%)', scale: 100, min: 0, max: 99, step: 'any' },
  { key: 'execution_delay_bars', label: 'Bars before a fill', scale: 1, min: 1, max: 30, step: 1 },
] as const;

/** 0.07 × 100 is 7.000000000000001 in floating point. Nobody should have to see that. */
const clean = (value: number) => Number(value.toPrecision(12));
const percent = (value: number) => `${(value * 100).toFixed(2)}%`.replace('-', '−');
const ratio = (value: number | null) => (value === null ? '—' : value.toFixed(2).replace('-', '−'));

function Stat({ label, value, money }: { label: string; value: string; money?: number }) {
  return <div><dt>{label}</dt><dd style={money ? { color: money > 0 ? 'var(--gain)' : 'var(--loss)' } : undefined}>{value}</dd></div>;
}

function Stats({ result }: { result: VectorBTBacktestResult }) {
  const closed = result.closed_trades ?? result.total_trades ?? 0;
  const trade = (value: string) => (closed > 0 ? value : '—');
  return <section className="pane" aria-label="Run statistics">
    <dl className="stats">
      <Stat label="Return" value={percent(result.total_return)} money={result.total_return} />
      <Stat label="Deepest fall" value={percent(-Math.abs(result.max_drawdown))} money={-Math.abs(result.max_drawdown)} />
      <Stat label="Trades closed, open" value={`${closed}, ${result.open_trades ?? 0}`} />
      <Stat label="Win rate" value={trade(percent(result.win_rate))} />
      <Stat label="Won, lost" value={trade(`${result.winning_trades}, ${result.losing_trades}`)} />
      <Stat label="Best trade" value={trade(percent(result.best_trade))} money={closed > 0 ? result.best_trade : 0} />
      <Stat label="Worst trade" value={trade(percent(result.worst_trade))} money={closed > 0 ? result.worst_trade : 0} />
      <Stat label="Average hold" value={trade(`${result.avg_trade_duration_minutes.toFixed(0)}m`)} />
      <Stat label="Profit factor" value={trade(ratio(result.profit_factor))} />
      <Stat label="Sharpe" value={ratio(result.sharpe_ratio)} />
      <Stat label="Sortino" value={ratio(result.sortino_ratio)} />
      <Stat label="Calmar" value={ratio(result.calmar_ratio)} />
    </dl>
    <p className="prose spaced">{closed === 0 ? 'No trade closed, so there are no trade statistics. ' : ''}Sharpe, Sortino and Calmar are scaled to a year, which makes them extreme on short runs.</p>
  </section>;
}

function Assumptions({ run, result }: { run: BacktestParams; result: VectorBTBacktestResult }) {
  return <details className="more"><summary>What was run</summary>
    <dl className="readings">
      <dt>Dates asked for</dt><dd>{run.start_date} to {run.end_date}</dd>
      <dt>Buy below, sell above</dt><dd>{formatGEX(run.entry_threshold)}, {formatGEX(run.exit_threshold)}</dd>
      <dt>Starting cash</dt><dd>${run.initial_cash.toLocaleString('en-US')}</dd>
      <dt>Cash used per trade</dt><dd>{percent(run.position_size)}</dd>
      <dt>Fee and slippage each way</dt><dd>{percent(result.fees ?? run.fees)}, {percent(result.slippage ?? run.slippage)}</dd>
      <dt>Delay before a fill</dt><dd>{result.execution_delay_bars ?? run.execution_delay_bars} bars</dd>
    </dl>
  </details>;
}

export default function BacktestPage() {
  const { demoModeEnabled } = useUIStore();
  const today = getCurrentTradingDateString();
  const [params, setParams] = useState<BacktestParams>({
    start_date: today, end_date: today, entry_threshold: -1e9, exit_threshold: 0,
    initial_cash: 100000, fees: 0.001, slippage: 0.001, position_size: 1, execution_delay_bars: 1,
  });
  const [submitted, setSubmitted] = useState<BacktestParams | null>(null);
  const demoStarted = useRef(false);
  const { data, isLoading, error, isFetching, refetch } = useVectorbtBacktest(submitted, submitted !== null);
  const set = (change: Partial<BacktestParams>) => setParams((previous) => ({ ...previous, ...change }));

  const futureDate = isFutureMarketDate(params.start_date, today) || isFutureMarketDate(params.end_date, today);
  const validDates = !futureDate && params.start_date !== '' && params.end_date !== '' && params.start_date <= params.end_date;
  const running = isLoading || isFetching;
  const unchanged = JSON.stringify(params) === JSON.stringify(submitted);

  const run = () => {
    if (!validDates) return;
    if (unchanged) void refetch();
    else setSubmitted(params);
  };

  // Results for real dates must not stay up beside dates that cannot be run.
  if (futureDate && submitted) setSubmitted(null);

  // Demo mode exists to show something straight away, so it runs once by itself.
  useEffect(() => {
    if (!demoModeEnabled) { demoStarted.current = false; return; }
    if (!validDates || demoStarted.current || submitted) return;
    demoStarted.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one automatic run when demo mode turns on
    setSubmitted(params);
  }, [demoModeEnabled, params, submitted, validDates]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (event.currentTarget.checkValidity()) run();
  };
  const result = submitted && !running ? data : undefined;
  const missed = result && submitted ? neverReached(result, submitted.entry_threshold) : null;
  const suggested = missed && levelsInside(missed.low, missed.high);
  const useSuggested = () => {
    if (!submitted || !suggested) return;
    const next = { ...submitted, ...suggested };
    setParams(next);
    setSubmitted(next);
  };

  return <>
    <div className="page-bar">
      <h1>Backtest</h1>
      <p className="muted">Buys the index when net GEX falls below a level and sells when it rises above another. It does not trade options.</p>
      {result && <div className="end"><DataContext provenance={result.provenance} /></div>}
    </div>
    <div className="panes backtest">
      <section className="pane params" aria-label="Settings">
        <form className="form" onSubmit={onSubmit}>
          <div><label htmlFor="backtest-start">From</label><input id="backtest-start" className="field" type="date" required max={params.end_date || today} value={params.start_date} onChange={(event) => set({ start_date: event.target.value })} /></div>
          <div><label htmlFor="backtest-end">To</label><input id="backtest-end" className="field" type="date" required min={params.start_date} max={today} value={params.end_date} onChange={(event) => set({ end_date: event.target.value })} /></div>
          {futureDate && <p role="alert" className="notice small full">That date is in the future. The latest session you can test is {today}.</p>}
          {NUMBERS.map(({ key, label, scale, ...limits }) => <div key={key} className={key === 'execution_delay_bars' ? 'full' : undefined}>
            <label htmlFor={`backtest-${key}`}>{label}</label>
            <input id={`backtest-${key}`} className="field" type="number" required {...limits} value={clean(params[key] * scale)} onChange={(event) => set({ [key]: clean(Number(event.target.value) / scale) })} />
          </div>)}
          <button type="submit" className="btn primary full" disabled={running || !validDates}>{running ? 'Running' : 'Run backtest'}</button>
        </form>
        <p className="prose spaced">Levels are net GEX. Fees and slippage are charged on the way in and again on the way out. Only days this app has captured can be tested. Past results do not predict future ones.</p>
      </section>
      <section className="pane" aria-label="Equity">
        <div className="pane-head"><h2>Account value</h2>
          {result && !unchanged && <p role="status" className="notice">Settings changed since this run</p>}
          {result && <span className="muted end">{formatMarketTimestamp(result.provenance?.actual_start ?? result.start_date)} to {formatMarketTimestamp(result.provenance?.actual_end ?? result.end_date)}</span>}
        </div>
        {missed && submitted && <p className="spaced-below">Nothing was bought. Net GEX stayed {formatGEX(missed.low) === formatGEX(missed.high) ? `at ${formatGEX(missed.low)}` : `between ${formatGEX(missed.low)} and ${formatGEX(missed.high)}`}, so it never fell below {formatGEX(submitted.entry_threshold)}. {suggested && <button type="button" className="textlink" onClick={useSuggested}>Run again with {formatGEX(suggested.entry_threshold)} and {formatGEX(suggested.exit_threshold)}</button>}</p>}
        <div className="chart-fill"><div className="inner">
          {running ? <EmptyState title="Running the backtest" />
            : error && submitted ? <EmptyState title="The backtest could not run" reason={error.message} onRetry={() => void refetch()} offerDemo />
            : result ? <ChartErrorBoundary chartName="The equity curve"><EquityCurveChart equityCurve={result.equity_curve} initialCash={result.initial_cash ?? submitted?.initial_cash ?? 100000} timestamps={result.equity_timestamps} /></ChartErrorBoundary>
            : <EmptyState title="Nothing has been run yet" reason="Choose the dates and levels, then run the backtest." />}
        </div></div>
        {result && submitted && <Assumptions run={submitted} result={result} />}
      </section>
      {result && <Stats result={result} />}
    </div>
  </>;
}
