'use client';

import { useRef, useState, type KeyboardEvent } from 'react';
import { ChartErrorBoundary, GammaDecayClock, MomentumGauge } from '@/components/charts';
import { GammaMagnetField, HedgingCascadeSimulator, HiddenFlowsPanel } from '@/components/dashboard';
import { SnapshotContext } from '@/components/ui/DataContext';
import { EmptyState } from '@/components/ui/EmptyState';
import { useDashboardData } from '@/hooks/useDashboardData';
import { ROOMY_SCREEN, useMediaQuery } from '@/hooks/useMediaQuery';
import { useRefresh } from '@/hooks/useRefresh';
import { noteFor, type ModelId } from '@/lib/flowNotes';
import type { GEXSnapshot } from '@/types';

const MODELS: { id: ModelId; label: string; question: string }[] = [
  { id: 'strikes', label: 'Strikes', question: 'Which strikes carry the gamma?' },
  { id: 'cascade', label: 'What if price moves', question: 'Would hedging add to a move or absorb it?' },
  { id: 'time', label: 'Time left', question: 'How much does the clock change gamma?' },
  { id: 'flow', label: 'Quiet flows', question: 'What needs hedging when price stands still?' },
];

/** alone: the model has the page to itself, so its table can run longer. */
function Model({ id, data, alone = false }: { id: ModelId; data: GEXSnapshot; alone?: boolean }) {
  const analytics = data.advanced_analytics;
  if (id === 'strikes') return <GammaMagnetField data={data} rows={alone ? 10 : 5} />;
  if (id === 'cascade') return <HedgingCascadeSimulator data={data} />;
  if (id === 'time') return <GammaDecayClock data={data} />;
  if (!analytics?.charm_vanna && !analytics?.hawkes) return <p className="prose">This capture has no time, volatility or activity estimates.</p>;
  return <div className="twin">
    <HiddenFlowsPanel data={analytics.charm_vanna} />
    <MomentumGauge data={analytics.hawkes} />
    {Boolean(data.metrics?.advanced_analytics_synthetic) && <p className="notice">Backfilled analytics: this old capture was saved without these figures, so they come from the demo generator and not from its option chain.</p>}
  </div>;
}

function Note({ id, data }: { id: ModelId; data: GEXSnapshot }) {
  const note = noteFor(id, data);
  if (!note) return null;
  return <div className="stack">
    <p className="finding">{note.finding}</p>
    <div className="prose">{note.limits.map((limit) => <p key={limit}>{limit}</p>)}</div>
  </div>;
}

function ModelTabs({ active, onSelect }: { active: ModelId; onSelect: (id: ModelId) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const last = MODELS.length - 1;
    const next = event.key === 'ArrowRight' ? (index + 1) % MODELS.length
      : event.key === 'ArrowLeft' ? (index + last) % MODELS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next === null) return;
    event.preventDefault();
    onSelect(MODELS[next].id);
    refs.current[next]?.focus();
  };
  return <div className="tabs" role="tablist" aria-label="Models">
    {MODELS.map(({ id, label }, index) => <button type="button" key={id} role="tab" className="tab" id={`tab-${id}`} aria-selected={active === id} aria-controls={`panel-${id}`} tabIndex={active === id ? 0 : -1}
      ref={(node) => { refs.current[index] = node; }} onClick={() => onSelect(id)} onKeyDown={(event) => onKeyDown(event, index)}>{label}</button>)}
  </div>;
}

export default function DealerFlowsPage() {
  const { gexData, isLoading, isStale, error } = useDashboardData();
  const [active, setActive] = useState<ModelId>('strikes');
  const roomy = useMediaQuery(ROOMY_SCREEN);
  const refresh = useRefresh();
  const current = MODELS.find(({ id }) => id === active)!;

  return <>
    <div className="page-bar">
      <h1>Dealer flows</h1>
      {!roomy && <ModelTabs active={active} onSelect={setActive} />}
      <div className="end"><SnapshotContext snapshot={gexData} isStale={isStale} /></div>
    </div>
    {gexData && error && <p role="alert" className="notice strip-note">The last refresh failed, so this is the capture before it. {error}</p>}
    {!gexData ? <EmptyState title={isLoading ? 'Loading the latest capture' : 'No market data right now'} reason={isLoading ? undefined : error ?? undefined} onRetry={isLoading ? undefined : refresh} offerDemo={!isLoading} />
      : roomy ? <div className="panes flows all">{MODELS.map(({ id, question }) => <section key={id} className="pane model">
        <h2>{question}</h2>
        <ChartErrorBoundary chartName="This model"><Model id={id} data={gexData} /></ChartErrorBoundary>
        <Note id={id} data={gexData} />
      </section>)}</div>
      : <div className="panes flows" role="tabpanel" id={`panel-${active}`} aria-labelledby={`tab-${active}`} tabIndex={0}>
        <section className="pane model"><h2>{current.question}</h2><ChartErrorBoundary key={active} chartName="This model"><Model id={active} data={gexData} alone /></ChartErrorBoundary></section>
        <aside className="pane" aria-label="What this shows"><Note id={active} data={gexData} /></aside>
      </div>}
  </>;
}
