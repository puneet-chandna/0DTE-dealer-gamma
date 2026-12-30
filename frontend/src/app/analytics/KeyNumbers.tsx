'use client';

import { Figure } from '@/components/ui/Figure';
import { Hint } from '@/components/ui/Hint';
import { GLOSSARY, type Explanation } from '@/lib/glossary';
import { clamp } from '@/lib/plot';
import { atrShare, bandPosition, changeOver, realisedVolatility, signed } from '@/lib/priceStats';
import { atMoneyVolatility, impliedMove, sidesAt } from '@/lib/smile';
import type { IVSurfacePoint, TechnicalIndicatorPoint } from '@/types';

/** The row, in the order it reads. The sheet explains the same names, for people who can't hover. */
const NAMES = {
  'Implied volatility': GLOSSARY.impliedVolatility,
  'Implied move': GLOSSARY.impliedMove,
  'Put minus call': GLOSSARY.putMinusCall,
  'Realised volatility': GLOSSARY.realisedVolatility,
  Change: GLOSSARY.change,
  'Place in the bands': GLOSSARY.placeInBands,
  RSI: GLOSSARY.rsi,
  ATR: GLOSSARY.atr,
} satisfies Record<string, Explanation>;
type Name = keyof typeof NAMES;

const PERIOD_NAMES: Record<string, string> = { '5d': '5-day', '1mo': '1-month', '3mo': '3-month', '6mo': '6-month', '1y': '1-year' };

/** Where a value sits on its own scale, with the usual range drawn lighter. */
function Gauge({ value, usual, colour }: { value: number | null; usual: [number, number]; colour: string }) {
  return <span className="gauge" aria-hidden="true">
    <i style={{ left: `${usual[0]}%`, right: `${100 - usual[1]}%` }} />
    {value !== null && <b style={{ transform: `translateX(${clamp(value, 0, 100)}%)`, color: colour }} />}
  </span>;
}

interface KeyNumbersProps { surface?: IVSurfacePoint[]; spot?: number; prices?: TechnicalIndicatorPoint[]; dailyCloses?: number[]; period: string }

/** One slim row that answers "how much is it moving, and which way" before any chart is read. */
export function KeyNumbers({ surface = [], spot = 0, prices = [], dailyCloses = [], period }: KeyNumbersProps) {
  const last = prices[prices.length - 1];
  const implied = atMoneyVolatility(surface);
  const move = impliedMove(surface, spot);
  const { skew } = sidesAt(surface, 0.01);
  const realised = realisedVolatility(dailyCloses);
  const change = changeOver(prices.map((point) => point.close));
  const place = last ? bandPosition(last) : null;
  const rsi = last?.rsi ?? null;
  const atr = last ? atrShare(last) : null;

  const cells: { name: Name; label?: string; value: string; note: string; gauge?: React.ReactNode }[] = [
    { name: 'Implied volatility', value: implied === null ? '—' : `${implied.toFixed(1)}%`, note: 'at the price now' },
    { name: 'Implied move', value: move ? `±${move.percent.toFixed(2)}%` : '—', note: move ? `±${move.cost.toFixed(2)} by expiry` : 'by expiry' },
    { name: 'Put minus call', value: skew === null ? '—' : signed(skew, 1), note: skew === null && surface.length ? 'no strikes 1% away' : 'points, 1% away' },
    { name: 'Realised volatility', value: realised === null ? '—' : `${realised.toFixed(1)}%`, note: 'last 20 days' },
    { name: 'Change', label: `${PERIOD_NAMES[period] ?? period} change`, value: change ? `${signed(change.percent, 2)}%` : '—', note: change ? `from ${change.from.toFixed(2)}` : 'first bar to last' },
    { name: 'Place in the bands', value: place === null ? '—' : `${place.toFixed(0)}%`.replace('-', '−'), note: 'lower to upper', gauge: <Gauge value={place} usual={[0, 100]} colour="var(--text)" /> },
    { name: 'RSI', value: rsi === null ? '—' : rsi.toFixed(1), note: 'usually 30 to 70', gauge: <Gauge value={rsi} usual={[30, 70]} colour="var(--violet)" /> },
    { name: 'ATR', value: atr === null ? '—' : `${atr.toFixed(2)}%`, note: last?.atr ? `${last.atr.toFixed(2)} a bar` : 'of the price, a bar' },
  ];
  return <dl className="key" aria-label="Key numbers">
    {cells.map(({ name, label, value, note, gauge }) => <div key={name}>
      <dt><Hint about={NAMES[name]}>{label ?? name}</Hint></dt>
      <dd><Figure>{value}</Figure>{gauge ?? null}<small>{note}</small></dd>
    </div>)}
  </dl>;
}

/** Every term in the row in full. */
export function Meanings() {
  return <>
    <button type="button" className="textlink" popoverTarget="key-meanings">What these mean</button>
    <div id="key-meanings" popover="auto" className="overlay meanings" role="dialog" aria-label="What the numbers mean">
      <div className="pane-head"><h2>What the numbers mean</h2><button type="button" className="btn end" popoverTarget="key-meanings" popoverTargetAction="hide">Close</button></div>
      <dl>{Object.values<Explanation>(NAMES).map(({ title, plain, pro }) => <div key={title}><dt>{title}</dt><dd>{plain} {pro && <small>{pro}</small>}</dd></div>)}</dl>
      <p className="muted small">They describe prices that have already been quoted. None of them says what happens next.</p>
    </div>
  </>;
}
