import { describe, expect, it } from 'vitest';
import { noteFor, type ToolId } from './flowNotes';
import type { GEXSnapshot, HawkesState } from '@/types';

const snapshot = (over: Partial<GEXSnapshot> = {}): GEXSnapshot => ({
  timestamp: '2026-12-30T17:00:00Z', spot_price: 7300, net_gex: -5e8, total_call_gex: 1e9, total_put_gex: -1.5e9, zero_gamma_level: 7350,
  dominant_strike: 7300, gex_by_strike: { 7300: -9e8, 7310: 4e8 }, metrics: {}, ...over,
});
const hawkes = (state: Partial<HawkesState>) => snapshot({ advanced_analytics: { charm_vanna: null, smoothed_net_gex: null, hawkes: { call_intensity: 0, put_intensity: 0, net_toxicity: 0, squeeze_score: 0, baseline_ready: true, ...state } } });
const finding = (tool: ToolId, data: GEXSnapshot) => noteFor(tool, data)?.finding;

describe('what each tool says', () => {
  it.each([
    [{ call_intensity: 0.6, put_intensity: 0.2 }, 'Calls are busier than puts, 3.0 to 1.'],
    [{ call_intensity: 0.2, put_intensity: 0.21 }, 'Puts are busier than calls.'],
    // Nothing on the other side is not "infinity to 1".
    [{ call_intensity: 0.6, put_intensity: 0 }, 'Calls are busier than puts.'],
    [{ call_intensity: 0.75, put_intensity: 0.75 }, 'Calls and puts are equally busy.'],
    [{ call_intensity: 0.004 }, 'Quiet just now. It rises when volume jumps between captures.'],
    [{ call_intensity: 0.6, baseline_ready: false }, 'Still learning what is normal. It needs a few captures.'],
    [{ call_intensity: 0.6, baseline_ready: undefined }, 'Still learning what is normal. It needs a few captures.'],
  ])('reads Hawkes activity %j', (state, said) => expect(finding('activity', hawkes(state))).toBe(said));

  it('says where activity comes from, how sure it is, and that it is no probability', () => {
    const said = noteFor('activity', hawkes({ provider_mode: 'yfinance_proxy', confidence_score: 0.54 }))!.limits.join(' ');
    expect(said).toMatch(/yahoo volume and open interest.*don’t say who bought.*54 out of 100.*not a probability/i);
    expect(noteFor('activity', hawkes({ confidence_score: Number.NaN }))!.limits.join(' ')).not.toMatch(/NaN|out of 100/);
  });

  it('has nothing to say without the figures', () => {
    expect(noteFor('activity', snapshot())).toBeNull();
    expect(noteFor('still', snapshot())).toBeNull();
  });

  it('reads the largest strike by its sign', () => {
    expect(finding('field', snapshot())).toBe('The 7,300 strike carries the most. Hedging there would push moves along.');
    expect(finding('field', snapshot({ gex_by_strike: { 7310: 4e8 } }))).toMatch(/7,310.*lean against moves/);
    expect(finding('field', snapshot({ gex_by_strike: {} }))).toMatch(/no strike/i);
  });

  it.each([[-1, /buy after a rise and sell after a fall/], [1, /sell after a rise and buy after a fall/], [0, /nothing to hedge/]])('says which way dealers would trade for net GEX %s', (net_gex, said) => expect(finding('cascade', snapshot({ net_gex }))).toMatch(said));

  it('names the larger of time and volatility', () => {
    const flows = (charm_flow: number, vanna_flow: number) => snapshot({ advanced_analytics: { hawkes: null, smoothed_net_gex: null, charm_vanna: { charm_flow, vanna_flow, net_hidden_flow: charm_flow + vanna_flow, charm_by_strike: {}, vanna_by_strike: {} } } });
    expect(finding('still', flows(-3, 2))).toMatch(/^time passing/i);
    expect(finding('still', flows(1, -2))).toMatch(/^falling volatility/i);
    expect(finding('still', flows(0, 0))).toMatch(/^neither/i);
  });

  it('never gives trading advice', () => {
    const all = (['field', 'activity', 'cascade', 'clock', 'still'] as const).flatMap((tool) => { const note = noteFor(tool, hawkes({ call_intensity: 1 })); return note ? [note.finding, ...note.limits] : []; }).join(' ');
    expect(all).not.toMatch(/you should|consider|stop loss|tight stops|go long|go short|take profit/i);
  });
});
