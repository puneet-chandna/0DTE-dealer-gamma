import axios from 'axios';
import type { ActivityResponse, DealerMapResponse, OptionsChainResponse, ProviderName, ProvidersResponse, SpotPriceResponse } from '@/types';
import { API_URL } from './server';

export const NO_SERVER = 'The data server is not answering.';

const api = axios.create({
  baseURL: API_URL,
});

// Give every screen the server's own reason, or say plainly that it did not answer.
api.interceptors?.response.use(undefined, (error: unknown) => {
  if (axios.isAxiosError(error)) {
    const detail = error.response?.data?.detail;
    if (typeof detail === 'string') error.message = detail;
    else if (!error.response) error.message = NO_SERVER;
  }
  return Promise.reject(error);
});

interface DemoRequestOptions {
  demo?: boolean;
}

interface ProviderRequestOptions extends DemoRequestOptions {
  provider?: ProviderName;
  symbol?: string;
}

function withRequestParams(
  params: Record<string, unknown>,
  options?: ProviderRequestOptions
) {
  const normalizedParams = Object.entries(params).reduce<Record<string, string | number | boolean>>(
    (accumulator, [key, value]) => {
      if (
        typeof value === 'string' ||
        typeof value === 'number' ||
        typeof value === 'boolean'
      ) {
        accumulator[key] = value;
      }

      return accumulator;
    },
    {}
  );

  if (options?.provider) {
    normalizedParams.provider = options.provider;
  }

  if (options?.demo) {
    normalizedParams.demo = true;
  }

  return normalizedParams;
}

export const healthAPI = {
  check: async () => {
    const response = await api.get('/health');
    return response.data;
  },
  root: async () => {
    const response = await api.get('/');
    return response.data;
  }
};

export const gexAPI = {
  getCurrentGEX: async (options?: ProviderRequestOptions) => {
    const response = await api.get('/api/gex/current', {
      params: withRequestParams({}, options),
    });
    return response.data;
  },
  getGEXByStrikes: async (
    minStrike?: number,
    maxStrike?: number,
    options?: ProviderRequestOptions
  ) => {
    const response = await api.get('/api/gex/strikes', {
      params: withRequestParams(
        {
          min_strike: minStrike,
          max_strike: maxStrike,
        },
        options
      ),
    });
    return response.data;
  },
  getCurrentRegime: async (options?: ProviderRequestOptions) => {
    const response = await api.get('/api/gex/regime', {
      params: withRequestParams({}, options),
    });
    return response.data;
  },
  getHistoricalGEX: async (
    startDate: string,
    endDate: string,
    interval?: string,
    options?: ProviderRequestOptions
  ) => {
    const response = await api.get('/api/gex/historical', {
      params: withRequestParams(
        {
          symbol: options?.symbol ?? 'SPX',
          start_date: startDate,
          end_date: endDate,
          interval,
          strikes: false,
        },
        options
      ),
    });
    return response.data;
  }
};

export const dataAPI = {
  getAvailableSymbols: async () => {
    return ['SPX'];
  },
  getKlines: async (symbol: string, interval: string, limit: number, startTime: number, endTime: number) => {
    const params = new URLSearchParams();
    params.append('symbol', symbol);
    params.append('interval', interval);
    params.append('limit', limit.toString());
    params.append('start_time', startTime.toString());
    params.append('end_time', endTime.toString());
    try {
        const response = await api.get(`/api/data/market-status?${params.toString()}`);
        return response.data;
    } catch {
        return [];
    }
  },
  getMarketStatus: async () => {
    const response = await api.get('/api/data/market-status');
    return response.data;
  },
  getProviders: async (): Promise<ProvidersResponse> => {
    const response = await api.get('/api/data/providers');
    return response.data;
  },
  getOptionsChain: async (symbol?: string, options?: ProviderRequestOptions) => {
    const response = await api.get<OptionsChainResponse>('/api/data/options-chain', {
      params: withRequestParams({ symbol }, options),
    });
    return response.data;
  },
  getSpotPrice: async (symbol?: string, options?: ProviderRequestOptions) => {
    const response = await api.get<SpotPriceResponse>('/api/data/spot-price', {
      params: withRequestParams({ symbol }, options),
    });
    return response.data;
  },
  getRiskFreeRate: async () => {
    const response = await api.get('/api/data/risk-free-rate');
    return response.data;
  }
};

export const analyticsAPI = {
  getSummaryStats: async (
    startDate?: string,
    endDate?: string,
    options?: ProviderRequestOptions & { symbol?: string }
  ) => {
    const response = await api.get('/api/analytics/summary-statistics', {
      params: withRequestParams(
        {
          symbol: options?.symbol ?? 'SPX',
          start_date: startDate,
          end_date: endDate,
        },
        options
      ),
    });
    return response.data;
  },
  getIVSurface: async (symbol: string, options?: ProviderRequestOptions) => {
    const response = await api.get('/api/analytics/iv-surface', {
      params: withRequestParams({ symbol }, options),
    });
    return response.data;
  },
  getTechnicalIndicators: async (
    symbol: string,
    period: string | number,
    interval: string,
    indicators: string | string[] = 'ATR,RSI,BBANDS',
    options?: ProviderRequestOptions
  ) => {
    const normalizedPeriod = typeof period === 'number' ? String(period) : period;
    const normalizedIndicators = Array.isArray(indicators)
      ? indicators.join(',')
      : indicators;

    const response = await api.get('/api/analytics/technical-indicators', {
      params: withRequestParams(
        {
          symbol,
          period: normalizedPeriod,
          interval,
          indicators: normalizedIndicators,
        },
        options
      ),
    });
    return response.data;
  },
  runVectorbtBacktest: async (params: Record<string, unknown>, options?: ProviderRequestOptions) => {
    try {
      const response = await api.get('/api/analytics/vectorbt-backtest', {
      params: withRequestParams(
        {
          symbol: 'SPX',
          ...params,
        },
        options
      ),
    });
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error) && typeof error.response?.data?.detail === 'string') {
        throw new Error(error.response.data.detail);
      }
      throw error;
    }
  },
  getGexVolatility: async () => {
    const response = await api.get('/api/analytics/gex-volatility');
    return response.data;
  },
  getBacktest: async (params: Record<string, unknown>, options?: ProviderRequestOptions) => {
    const response = await api.get('/api/analytics/backtest', {
      params: withRequestParams(
        {
          symbol: 'SPX',
          ...params,
        },
        options
      ),
    });
    return response.data;
  }
};

export const flowAPI = {
  getMap: async (options?: ProviderRequestOptions) =>
    (await api.get<DealerMapResponse>('/api/flow/map', { params: withRequestParams({ symbol: options?.symbol ?? 'SPX' }, options) })).data,
  getActivity: async (options?: ProviderRequestOptions) =>
    (await api.get<ActivityResponse>('/api/flow/activity', { params: withRequestParams({ symbol: options?.symbol ?? 'SPX' }, options) })).data,
};

export const websocketAPI = {
  getConnections: async () => {
    const response = await api.get('/ws/connections');
    return response.data;
  }
};
