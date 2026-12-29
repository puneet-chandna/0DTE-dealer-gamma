import { afterEach, describe, expect, it, vi } from 'vitest';

async function load(environment: Record<string, string>) {
  vi.resetModules();
  Object.entries(environment).forEach(([name, value]) => vi.stubEnv(name, value));
  return import('./server');
}

describe('where the data server is', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is the page\'s own address in the installable app, whatever port it got', async () => {
    const { API_URL, socketUrl } = await load({ NEXT_PUBLIC_SAME_SERVER: 'true', NEXT_PUBLIC_API_URL: 'http://localhost:8000' });
    expect(API_URL).toBe('');
    expect(socketUrl()).toBe(`ws://${window.location.host}/ws`);
  });

  it('is the configured server otherwise', async () => {
    const { API_URL, socketUrl } = await load({ NEXT_PUBLIC_API_URL: 'https://api.example.com', NEXT_PUBLIC_WS_URL: 'wss://api.example.com/ws' });
    expect(API_URL).toBe('https://api.example.com');
    expect(socketUrl()).toBe('wss://api.example.com/ws');
  });
});
