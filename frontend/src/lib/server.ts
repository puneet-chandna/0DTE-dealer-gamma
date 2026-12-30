/** Where the data server is. The installable app serves the page and the data from one address. */
const sameServer = process.env.NEXT_PUBLIC_SAME_SERVER === 'true';

export const API_URL = sameServer ? '' : process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export function socketUrl(): string {
  if (sameServer) return `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;
  return process.env.NEXT_PUBLIC_WS_URL || 'ws://localhost:8000/ws';
}
