'use client';

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useDashboardData } from '@/hooks/useDashboardData';
import { useUIStore } from '@/stores/uiStore';

const MARKET_QUERIES = ['gex', 'flow', 'analytics', 'iv-surface', 'technical-indicators'];

/** Fetch everything on screen again. A backtest only reruns when it is submitted. */
export function useRefresh(): () => void {
  const queryClient = useQueryClient();
  const { reconnect } = useDashboardData();
  const { autoRefreshEnabled } = useUIStore();
  return useCallback(() => {
    void queryClient.invalidateQueries({ predicate: (query) => MARKET_QUERIES.includes(String(query.queryKey[0])) });
    if (autoRefreshEnabled) reconnect();
  }, [autoRefreshEnabled, queryClient, reconnect]);
}
