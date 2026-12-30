import { GLOSSARY } from './glossary';

/** The four pages, in the order of the tabs and their number keys. */
export const PAGES = [
  { href: '/dashboard', label: 'Dashboard', about: GLOSSARY.pageDashboard },
  { href: '/analytics', label: 'Analytics', about: GLOSSARY.pageAnalytics },
  { href: '/dealer-flows', label: 'Dealer flows', about: GLOSSARY.pageFlows },
  { href: '/backtest', label: 'Backtest', about: GLOSSARY.pageBacktest },
] as const;

/** Seconds between refreshes. Zero means the screen holds still. */
export const UPDATE_CHOICES = [0, 5, 10, 30, 60] as const;
export const updateLabel = (seconds: number) => (seconds === 0 ? 'Updates off' : `Every ${seconds}s`);
