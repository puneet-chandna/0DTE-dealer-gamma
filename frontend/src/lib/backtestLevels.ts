import type { VectorBTBacktestResult } from '@/types';

export interface Levels { entry_threshold: number; exit_threshold: number }

const ROUND = 1e7; // $0.01B, the precision net GEX is shown with

/** Levels a quarter in from each end of what net GEX actually did, or null if it barely moved. */
export function levelsInside(low: number, high: number): Levels | null {
  const inside = (share: number) => Math.round((low + (high - low) * share) / ROUND) * ROUND;
  const levels = { entry_threshold: inside(0.25), exit_threshold: inside(0.75) };
  return levels.entry_threshold < levels.exit_threshold ? levels : null;
}

/** The range net GEX kept to, when that range is why a run bought nothing. */
export function neverReached(result: VectorBTBacktestResult, entry: number): { low: number; high: number } | null {
  const { net_gex_low: low, net_gex_high: high, total_trades: trades } = result;
  if (trades > 0 || typeof low !== 'number' || typeof high !== 'number') return null;
  return low >= entry ? { low, high } : null;
}
