'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChartErrorBoundary, EquityCurveChart } from '@/components/charts';
import { DataContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { Figure } from '@/components/ui/Figure';
import { Hint, HintOver } from '@/components/ui/Hint';
import { useVectorbtBacktest } from '@/hooks/useAnalyticsData';
import { levelsInside, neverReached } from '@/lib/backtestLevels';
import { GLOSSARY, type Explanation } from '@/lib/glossary';
import { signed } from '@/lib/priceStats';
import { formatGEX, formatMarketTimestamp, getCurrentTradingDateString, isFutureMarketDate } from '@/lib/utils';
import { useUIStore } from '@/stores/uiStore';
import type { VectorBTBacktestResult } from '@/types';
import './backtest.css';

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
  { key: 'entry_threshold', label: 'Buy below ($B)', about: GLOSSARY.buyBelow, scale: 1e-9, step: 'any' },
  { key: 'exit_threshold', label: 'Sell above ($B)', about: GLOSSARY.sellAbove, scale: 1e-9, step: 'any' },
  { key: 'initial_cash', label: 'Starting cash ($)', about: GLOSSARY.startingCash, scale: 1, min: 1, step: 'any' },
  { key: 'position_size', label: 'Cash per trade (%)', about: GLOSSARY.cashPerTrade, scale: 100, min: 1, max: 100, step: 'any' },
  { key: 'fees', label: 'Fee (%)', about: GLOSSARY.fee, scale: 100, min: 0, max: 99, step: 'any' },
  { key: 'slippage', label: 'Slippage (%)', about: GLOSSARY.slippage, scale: 100, min: 0, max: 99, step: 'any' },
  { key: 'execution_delay_bars', label: 'Bars before a fill', about: GLOSSARY.fillDelay, scale: 1, min: 1, max: 30, step: 1 },
] as const;

/** 0.07 × 100 is 7.000000000000001 in floating point. Nobody should have to see that. */
const clean = (value: number) => Number(value.toPrecision(12));
const percent = (value: number) => `${(value * 100).toFixed(2)}%`.replace('-', '−');
const gain = (value: number) => `${signed(value * 100, 2)}%`;
const ratio = (value: number | null) => (value === null ? '—' : value.toFixed(2).replace('-', '−'));

/** Money made or lost is green or red. Any other signed number keeps the colours it has everywhere else. */
function Stat({ about, value, money = false }: { about: Explanation; value: string; money?: boolean }) {
  return <><dt><Hint about={about}>{about.title}</Hint></dt><dd className={money ? 'money' : undefined}><Figure>{value}</Figure></dd></>;
}

/** Results in the order people ask for them: how much, at what risk, from how many trades. */
function Stats({ result, startingCash }: { result?: VectorBTBacktestResult; startingCash: number }) {
  const closed = result?.closed_trades ?? result?.total_trades ?? 0;
  const of = (read: (done: VectorBTBacktestResult) => string) => (result ? read(result) : '—');
  const trade = (read: (done: VectorBTBacktestResult) => string) => (closed > 0 ? of(read) : '—');
  const last = result?.equity_curve.at(-1);
  const made = last === undefined ? null : last - startingCash;
  return <section className="pane results" aria-label="Run statistics" aria-busy={!result}>
    <div className="outcome money">
      <h2>Return</h2>
      <p className="total"><Figure>{of((done) => gain(done.total_return))}</Figure></p>
      <p className="muted">{made === null ? 'Waiting for the run' : Math.abs(made) < 0.005 ? 'The account ended where it started' : <>{made > 0 ? 'Made' : 'Lost'} ${Math.abs(made).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</>}</p>
      <dl className="readings">
        <Stat about={GLOSSARY.deepestFall} value={of((done) => gain(-Math.abs(done.max_drawdown)))} money />
      </dl>
    </div>
    <div>
      <h3>Return for the risk taken</h3>
      <dl className="readings">
        <Stat about={GLOSSARY.sharpe} value={of((done) => ratio(done.sharpe_ratio))} />
        <Stat about={GLOSSARY.sortino} value={of((done) => ratio(done.sortino_ratio))} />
        <Stat about={GLOSSARY.calmar} value={of((done) => ratio(done.calmar_ratio))} />
      </dl>
      <p className="prose small">Scaled to a year, which makes them extreme on short runs.</p>
    </div>
    <div>
      <h3>Trades</h3>
      {closed > 0 && result
        ? <div className="won-lost" role="img" aria-label={`${result.winning_trades} won, ${result.losing_trades} lost`}><i style={{ flexGrow: result.winning_trades }} /><i style={{ flexGrow: result.losing_trades }} /></div>
        : <div className="won-lost" aria-hidden="true" />}
      <dl className="readings">
        <Stat about={GLOSSARY.tradesClosed} value={of((done) => `${closed}, ${done.open_trades ?? 0}`)} />
        <Stat about={GLOSSARY.wonLost} value={trade((done) => `${done.winning_trades}, ${done.losing_trades}`)} />
        <Stat about={GLOSSARY.winRate} value={trade((done) => percent(done.win_rate))} />
        <Stat about={GLOSSARY.bestTrade} value={trade((done) => gain(done.best_trade))} money />
        <Stat about={GLOSSARY.worstTrade} value={trade((done) => gain(done.worst_trade))} money />
        <Stat about={GLOSSARY.averageHold} value={trade((done) => `${done.avg_trade_duration_minutes.toFixed(0)}m`)} />
        <Stat about={GLOSSARY.profitFactor} value={trade((done) => ratio(done.profit_factor))} />
      </dl>
      {result && closed === 0 && <p className="prose small">No trade closed, so there are no trade statistics.</p>}
    </div>
  </section>;
}

function Assumptions({ run, result }: { run: BacktestParams; result?: VectorBTBacktestResult }) {
  return <details className="more"><summary>What was run</summary>
    <dl className="readings">
      <dt>Dates asked for</dt><dd>{run.start_date} to {run.end_date}</dd>
      <dt>Buy below, sell above</dt><dd>{formatGEX(run.entry_threshold)}, {formatGEX(run.exit_threshold)}</dd>
      <dt>Starting cash</dt><dd>${run.initial_cash.toLocaleString('en-US')}</dd>
      <dt>Cash used per trade</dt><dd>{percent(run.position_size)}</dd>
      <dt>Fee and slippage each way</dt><dd>{percent(result?.fees ?? run.fees)}, {percent(result?.slippage ?? run.slippage)}</dd>
      <dt>Delay before a fill</dt><dd>{result?.execution_delay_bars ?? run.execution_delay_bars} bars</dd>
    </dl>
  </details>;
}

/** The settings form, so a button outside it checks the same fields. */
const SETTINGS = 'backtest-settings';

/** Before the first run: what the current settings would do, and what will be drawn here. */
function Idle({ params, ready }: { params: BacktestParams; ready: boolean }) {
  return <div className="idle-chart">
    <div className="sketch" aria-hidden="true"><i /><i /></div>
    <div className="empty" role="status">
      <strong>Nothing has been run yet</strong>
      <p className="prose">With these settings it buys when net GEX falls below <b>{formatGEX(params.entry_threshold)}</b>, sells when it rises above <b>{formatGEX(params.exit_threshold)}</b>, and starts with <b>${params.initial_cash.toLocaleString('en-US')}</b>.</p>
      <p className="muted small">The account will be drawn here, green over the starting cash and red under it, with every fall from its high below.</p>
      <div className="actions"><button type="submit" form={SETTINGS} className="btn" disabled={!ready}>Run with these settings</button></div>
    </div>
  </div>;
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
    setSubmitted(params);
  }, [demoModeEnabled, params, submitted, validDates]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (event.currentTarget.checkValidity()) run();
  };
  const result = submitted && !running ? data : undefined;
  const hasResults = submitted !== null && (running || !error);
  const missed = result && submitted ? neverReached(result, submitted.entry_threshold) : null;
  const suggested = missed && levelsInside(missed.low, missed.high);
  const useSuggested = () => {
    if (!submitted || !suggested) return;
    const next = { ...submitted, ...suggested };
    setParams(next);
    setSubmitted(next);
  };

  return <div className="backtest-page">
    <div className="page-bar">
      <h1>Backtest</h1>
      <p className="muted">Buys the index when net GEX falls below a level and sells when it rises above another. It does not trade options.</p>
      {result && <div className="end"><DataContext provenance={result.provenance} /></div>}
    </div>
    <div className={`panes run${hasResults ? '' : ' without-results'}`}>
      <section className="pane params" aria-label="Settings">
        <form id={SETTINGS} className="form" onSubmit={onSubmit}>
          <div><label htmlFor="backtest-start">From</label><input id="backtest-start" className="field" type="date" required max={params.end_date || today} value={params.start_date} onChange={(event) => set({ start_date: event.target.value })} /></div>
          <div><label htmlFor="backtest-end">To</label><input id="backtest-end" className="field" type="date" required min={params.start_date} max={today} value={params.end_date} onChange={(event) => set({ end_date: event.target.value })} /></div>
          {futureDate && <p role="alert" className="notice small full">That date is in the future. The latest session you can test is {today}.</p>}
          {NUMBERS.map(({ key, label, about, scale, ...limits }) => <div key={key} className={key === 'execution_delay_bars' ? 'full' : undefined}>
            <HintOver about={about}><label htmlFor={`backtest-${key}`}>{label}</label></HintOver>
            <input id={`backtest-${key}`} className="field" type="number" required {...limits} value={clean(params[key] * scale)} onChange={(event) => set({ [key]: clean(Number(event.target.value) / scale) })} />
          </div>)}
          <button type="submit" className="btn primary full" disabled={running || !validDates}>{running ? 'Running' : 'Run backtest'}</button>
        </form>
        <p className="prose spaced">Levels are net GEX. Fees and slippage are charged on the way in and again on the way out. Only days this app has captured can be tested. Past results do not predict future ones.</p>
      </section>
      <section className="pane" aria-label="Equity">
        <div className="pane-head"><h2><Hint about={GLOSSARY.accountValue}>Account value</Hint></h2>
          {result && !unchanged && <p role="status" className="notice">Settings changed since this run</p>}
          {result && <span className="muted end">{formatMarketTimestamp(result.provenance?.actual_start ?? result.start_date)} to {formatMarketTimestamp(result.provenance?.actual_end ?? result.end_date)}</span>}
        </div>
        {missed && submitted && <p className="spaced-below">Nothing was bought. Net GEX stayed {formatGEX(missed.low) === formatGEX(missed.high) ? `at ${formatGEX(missed.low)}` : `between ${formatGEX(missed.low)} and ${formatGEX(missed.high)}`}, so it never fell below {formatGEX(submitted.entry_threshold)}. {suggested && <button type="button" className="textlink" onClick={useSuggested}>Run again with {formatGEX(suggested.entry_threshold)} and {formatGEX(suggested.exit_threshold)}</button>}</p>}
        <div className="chart-fill"><div className="inner">
          {running ? <div className="waiting" role="status"><strong>Running the backtest</strong></div>
            : error && submitted ? <EmptyState title="The backtest could not run" reason={error.message} onRetry={() => void refetch()} offerDemo />
            : result ? <ChartErrorBoundary chartName="The equity curve"><EquityCurveChart equityCurve={result.equity_curve} initialCash={result.initial_cash ?? submitted?.initial_cash ?? 100000} timestamps={result.equity_timestamps} /></ChartErrorBoundary>
            : <Idle params={params} ready={validDates} />}
        </div></div>
        {hasResults && <Assumptions run={submitted} result={result} />}
      </section>
      {hasResults && <Stats result={result} startingCash={result?.initial_cash ?? submitted.initial_cash} />}
    </div>
  </div>;
}
