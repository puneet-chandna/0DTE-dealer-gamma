'use client';

import { useUIStore } from '@/stores/uiStore';

/** What happened, why, and the two things that can be done about it. */
export function EmptyState({ title, reason, onRetry, offerDemo = false }: { title: string; reason?: string; onRetry?: () => void; offerDemo?: boolean }) {
  const { demoModeEnabled, setDemoMode } = useUIStore();
  const demo = offerDemo && !demoModeEnabled;
  return <div className="empty" role={onRetry ? 'alert' : 'status'}>
    <strong>{title}</strong>
    {reason && <p className="prose">{reason}</p>}
    {(onRetry || demo) && <div className="actions">
      {onRetry && <button type="button" className="btn" onClick={onRetry}>Try again</button>}
      {demo && <button type="button" className="btn primary" onClick={() => setDemoMode(true)}>Open demo data</button>}
    </div>}
  </div>;
}
