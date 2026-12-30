import { describe, expect, it } from 'vitest';
import { activity, fit } from '@/test/flow';
import { contracts, describePace, minutesText, times } from './activity';

describe('trading pace in words', () => {
  it('writes counts short', () => {
    expect([0, 940, 9_949, 12_449, 99_600, 1_240_000].map(contracts)).toEqual(['0', '940', '9,949', '12.4K', '100K', '1.2M']);
    expect([1.13, 12.4].map(times)).toEqual(['1.1×', '12×']);
    expect([0.6, 4.4].map(minutesText)).toEqual(['about a minute', 'about 4 minutes']);
  });

  it('leads with the side that is furthest from its usual pace', () => {
    const burst = activity({}, { put: fit({ now: 3200, echo: 0.7, fades_in: 6 }) });
    expect(describePace(burst)).toBe('Puts are trading at 3.2× their usual pace. About 70% of put trading is echo, set off by earlier trades. Without something new, half of this burst is gone in about 6 minutes.');
    expect(describePace(burst, true)).toBe('Puts are trading at 3.2× their usual pace. Without something new, half of this burst is gone in about 6 minutes.');
    expect(describePace(activity({}, { call: fit({ now: 400, echo: 0 }) }))).toBe('Calls are quieter than usual, at 0.4× their usual pace.');
  });

  it('says when nothing stands out, and claims no echo it did not find', () => {
    expect(describePace(activity({}, { call: fit({ echo: 0, fades_in: null }), put: fit({ echo: 0, fades_in: null }) }))).toBe('Calls and puts are trading at about their usual pace.');
  });

  it('says what it is waiting for before there is a model', () => {
    const none = { call: null, put: null };
    expect(describePace(activity({ known_minutes: 12.6 }, none))).toBe('Counting trades. The model needs 30 minutes to learn the usual pace and has 12.');
    expect(describePace(activity({ starts: [], ends: [], known_minutes: 0 }, none))).toMatch(/^One capture so far/);
    expect(describePace(activity({ starts: [], ends: [], known_minutes: 0, captured_at: null }, none))).toMatch(/^No trades counted this session/);
  });
});
