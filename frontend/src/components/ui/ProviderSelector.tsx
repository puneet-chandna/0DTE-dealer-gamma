'use client';

import { useProviders } from '@/hooks/useProviders';
import { useUIStore } from '@/stores/uiStore';

export function ProviderSelector() {
  const { data, isLoading } = useProviders();
  const { selectedProvider, setSelectedProvider } = useUIStore();
  const providers = data?.providers ?? [];

  return <select
    aria-label="Data provider"
    className="field"
    value={selectedProvider}
    disabled={isLoading || providers.length === 0}
    onChange={(event) => setSelectedProvider(event.target.value as typeof selectedProvider)}
  >
    {providers.length === 0 && <option value={selectedProvider}>Data provider</option>}
    {providers.map((provider) => <option key={provider.name} value={provider.name} disabled={!provider.is_available}>
      {provider.display_name}{provider.is_available ? '' : provider.requires_api_key ? ' (needs an API key)' : ' (unavailable)'}
    </option>)}
  </select>;
}
