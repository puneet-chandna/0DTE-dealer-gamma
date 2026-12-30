'use client';

import { useQuery } from '@tanstack/react-query';
import { useMenuKey } from '@/hooks/useMenuKey';
import { healthAPI } from '@/lib/api';
import { useOverlayStore } from '@/stores/overlayStore';
import { Dialog } from './Dialog';

const TERMS: [string, string][] = [
  ['Gamma exposure (GEX)', 'An estimate of how many dollars of S&P 500 exposure dealers would buy or sell to stay hedged when price moves 1%.'],
  ['Positive and negative gamma', 'With positive gamma, hedging sells into rises and buys into falls, which leans against moves. With negative gamma it does the reverse and can add to them.'],
  ['Zero gamma', 'The price where the model’s net gamma changes sign. The model keeps each contract’s implied volatility fixed while it looks for that price.'],
  ['Gamma map', 'The same estimate worked out again for every price and time until the close. It keeps today’s open positions and implied volatility as they are, so it shows what those positions imply. It is not a forecast of the price.'],
  ['Hawkes activity', 'A model of trades that set off more trades. It is fitted to how many contracts traded each minute over the last two hours, and it says how much of the pace is an echo of earlier trades. It does not know who bought and who sold.'],
  ['The big assumption', 'Dealers are taken to be long calls and short puts. Open interest does not say who holds what, so the real position can be different, even opposite.'],
  ['SPX from SPY', 'With Yahoo Finance, SPX is estimated from SPY options, with prices multiplied by 10. The instrument used is always named on screen.'],
  ['How old the data is', 'Free quotes can be about 15 minutes late, and open interest changes once a day. The capture time on screen is when this app fetched the data, not when the quote was made.'],
];
const KEYS: [string, string][] = [['1 to 4', 'Switch page'], ['R', 'Refresh'], ['D', 'Demo data on or off'], ['S', 'Show or hide readings'], ['?', 'This page']];

function Version() {
  const { data } = useQuery({ queryKey: ['version'], queryFn: healthAPI.check, staleTime: Infinity });
  return <p className="version muted">Rehedge {data?.version} <a className="textlink" href="https://github.com/puneet-chandna/rehedge/issues/new/choose" target="_blank" rel="noreferrer">Report a problem</a></p>;
}

export function HelpDialog() {
  const show = useOverlayStore((state) => state.show);
  const menuKey = useMenuKey();
  return <Dialog name="help" label="Help, method and limits">
    <div className="help">
      <div className="pane-head"><h2>Method and limits</h2><button type="button" className="btn end" autoFocus onClick={() => show(null)}>Close</button></div>
      <p className="prose">This is a research and learning tool. It is <strong>not financial advice</strong>, and nothing here says what price will do next. Same-day options can lose all their value within minutes.</p>
      <p className="prose">Point at any name on screen, or tap it, to read what it means in plain words.</p>
      <dl>{TERMS.map(([term, meaning]) => <div key={term}><dt>{term}</dt><dd>{meaning}</dd></div>)}</dl>
      <h3>Keyboard</h3>
      <dl className="keys">{[[menuKey, 'Search every command'], ...KEYS].map(([key, action]) => <div key={key}><dt><kbd>{key}</kbd></dt><dd>{action}</dd></div>)}</dl>
      <Version />
    </div>
  </Dialog>;
}
