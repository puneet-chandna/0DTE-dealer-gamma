/**
 * 0DTE GEX Frontend - Utility Functions
 */

import { type ClassValue, clsx } from 'clsx';
import type { GEXSnapshot } from '@/types';

const MARKET_TIME_ZONE = 'America/New_York';

/**
 * Merge class names with clsx (for conditional classes).
 */
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}

/**
 * Format large numbers with abbreviations (K, M, B).
 */
export function formatNumber(value: number, decimals: number = 2): string {
  if (Math.abs(value) >= 1e9) {
    return `${(value / 1e9).toFixed(decimals)}B`;
  }
  if (Math.abs(value) >= 1e6) {
    return `${(value / 1e6).toFixed(decimals)}M`;
  }
  if (Math.abs(value) >= 1e3) {
    return `${(value / 1e3).toFixed(decimals)}K`;
  }
  return value.toFixed(decimals);
}

/**
 * Signed dollars of gamma exposure, e.g. +$1.50B or −$297M. The sign comes
 * before the dollar sign, and small values keep a unit that still says something.
 */
export function formatGEX(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const size = Math.abs(value);
  if (size < 500) return '$0';
  const amount = size >= 999.5e6 ? `${(size / 1e9).toFixed(2)}B`
    : size >= 9.95e6 ? `${(size / 1e6).toFixed(0)}M`
    : size >= 999.5e3 ? `${(size / 1e6).toFixed(1)}M`
    : `${(size / 1e3).toFixed(0)}K`;
  return `${value < 0 ? '−' : '+'}$${amount}`;
}

/** An index level. Levels are points, so they carry no dollar sign. */
export function formatLevel(value: number, decimals: number = 2): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/**
 * Format currency value.
 */
export function formatCurrency(value: number, decimals: number = 2): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatMarketTimestamp(timestamp: string): string | null {
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return null;

  const dateLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: MARKET_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(parsed);
  const timeLabel = new Intl.DateTimeFormat('en-US', {
    timeZone: MARKET_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(parsed);

  return `${dateLabel} ${timeLabel} ET`;
}

function readZeroGammaRelation(snapshot?: Pick<GEXSnapshot, 'metrics'> | null) {
  const relation = snapshot?.metrics?.zero_gamma_relation;
  return relation === 'below_range' || relation === 'above_range' ? relation : null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function hasZeroGammaCrossing(snapshot?: Pick<GEXSnapshot, 'metrics'> | null): boolean {
  const crossingMetric = snapshot?.metrics?.zero_gamma_crossing_found;

  if (typeof crossingMetric === 'boolean') return crossingMetric;
  if (typeof crossingMetric === 'number') return Number.isFinite(crossingMetric) && crossingMetric !== 0;
  if (typeof crossingMetric === 'string') {
    const normalized = crossingMetric.trim().toLowerCase();
    if (['false', '0', 'no', 'off'].includes(normalized)) return false;
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  }

  return false;
}

/** The zero gamma level, or null when the capture has no usable one. */
export function zeroGammaLevel(snapshot: Pick<GEXSnapshot, 'metrics' | 'zero_gamma_level'>): number | null {
  return hasZeroGammaCrossing(snapshot) && isFiniteNumber(snapshot.zero_gamma_level) ? snapshot.zero_gamma_level : null;
}

export function formatZeroGammaValue(snapshot?: GEXSnapshot | null): string {
  if (!snapshot) return '--';

  if (!hasZeroGammaCrossing(snapshot)) {
    const relation = readZeroGammaRelation(snapshot);

    if (relation === 'above_range') return 'Above range';
    if (relation === 'below_range') return 'Below range';
    if (snapshot.metrics?.zero_gamma_method === 'repriced_fixed_contract_iv') return 'No root found';

    return 'Unknown';
  }

  if (!isFiniteNumber(snapshot.zero_gamma_level)) return 'Unknown';

  return formatLevel(snapshot.zero_gamma_level);
}

export function formatZeroGammaStatus(snapshot?: GEXSnapshot | null): string {
  if (!snapshot) return '--';

  if (!hasZeroGammaCrossing(snapshot)) {
    const relation = readZeroGammaRelation(snapshot);

    if (relation === 'above_range') return 'Above sampled range';
    if (relation === 'below_range') return 'Below sampled range';
    if (snapshot.metrics?.zero_gamma_method === 'repriced_fixed_contract_iv') return 'No crossing detected within ±20% of spot';

    return 'Unknown';
  }

  if (!isFiniteNumber(snapshot.zero_gamma_level) || !isFiniteNumber(snapshot.spot_price)) {
    return 'Unknown';
  }

  const distanceToZeroGamma = snapshot.zero_gamma_level - snapshot.spot_price;
  const distancePercent =
    snapshot.spot_price === 0 ? null : (distanceToZeroGamma / snapshot.spot_price) * 100;
  const percentText =
    distancePercent === null || !Number.isFinite(distancePercent)
      ? 'N/A'
      : `${Math.abs(distancePercent).toFixed(2)}%`;

  return `${formatLevel(Math.abs(distanceToZeroGamma))} ${distanceToZeroGamma >= 0 ? 'above' : 'below'} spot (${percentText})`;
}

/**
 * Format percentage with sign.
 */
export function formatPercent(value: number, decimals: number = 2): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(decimals)}%`;
}

/**
 * Parse date string to Date object in ET timezone.
 */
export function parseETDate(dateString: string): Date {
  // SPX trades in ET - ensure proper timezone handling
  return new Date(dateString);
}

export function getCurrentMarketDateString(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: MARKET_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(now);
  const partLookup = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return `${partLookup.year}-${partLookup.month}-${partLookup.day}`;
}

/** Match the backend's weekday session convention; holidays are not resolved. */
export function getCurrentTradingDateString(now: Date = new Date()): string {
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone: MARKET_TIME_ZONE, hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => Number(clock.find(item => item.type === type)?.value);
  const day = new Date(`${getCurrentMarketDateString(now)}T12:00:00Z`);
  if (part('hour') * 60 + part('minute') < 9 * 60 + 30) day.setUTCDate(day.getUTCDate() - 1);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export function isFutureMarketDate(
  dateString: string,
  marketDate: string = getCurrentMarketDateString()
): boolean {
  if (!dateString) return false;
  return dateString > marketDate;
}

/**
 * Check if current time is within market hours (9:30 AM - 4:00 PM ET).
 */
export function isMarketOpen(): boolean {
  const now = new Date();
  // Convert to ET
  const etTime = new Date(
    now.toLocaleString('en-US', { timeZone: MARKET_TIME_ZONE })
  );

  const hours = etTime.getHours();
  const minutes = etTime.getMinutes();
  const day = etTime.getDay();

  // Weekends
  if (day === 0 || day === 6) return false;

  // Before 9:30 AM
  if (hours < 9 || (hours === 9 && minutes < 30)) return false;

  // After 4:00 PM
  if (hours >= 16) return false;

  return true;
}
