'use client';

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { flowAPI } from '@/lib/api';
import { getAppDataMode } from '@/lib/appMode';
import { readMap } from '@/lib/dealerMap';
import { useMarketStatus } from './useMarketStatus';
import { useUIStore } from '@/stores/uiStore';
import type { ProviderName } from '@/types';

// Full chains are saved about once a minute. The demo moves to its next capture every five seconds.
const LIVE_MS = 20_000;
const DEMO_MS = 5_000;

function useFlowQuery<T>(name: string, fetcher: (options: { demo: boolean; provider: ProviderName }) => Promise<T>) {
  const { autoRefreshEnabled, demoModeEnabled, selectedProvider } = useUIStore();
  return useQuery({
    queryKey: ['flow', getAppDataMode(demoModeEnabled), selectedProvider, name],
    queryFn: () => fetcher({ demo: demoModeEnabled, provider: selectedProvider }),
    refetchInterval: autoRefreshEnabled ? (demoModeEnabled ? DEMO_MS : LIVE_MS) : false,
    staleTime: DEMO_MS,
  });
}

/** What dealers would have to trade at every price and time until the close. */
export function useDealerMap() {
  const query = useFlowQuery('map', flowAPI.getMap);
  const field = useMemo(() => (query.data ? readMap(query.data) : null), [query.data]);
  const { data: market } = useMarketStatus();
  return { ...query, field, ended: market?.is_open === false && query.data?.is_demo === false };
}

/** How fast calls and puts are trading today. */
export const useActivity = () => useFlowQuery('activity', flowAPI.getActivity);
