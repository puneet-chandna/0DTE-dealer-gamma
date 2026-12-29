import type { Metadata } from 'next';
import { IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';
import './globals.css';
import { QueryProvider } from '@/providers/QueryProvider';
import { AppShell } from '@/components/app/AppShell';
import { DashboardDataProvider } from '@/hooks/useDashboardData';

const plex = IBM_Plex_Sans({ variable: '--font-plex', subsets: ['latin'], weight: ['400', '500', '600'], display: 'swap' });
const plexCondensed = IBM_Plex_Sans_Condensed({ variable: '--font-plex-condensed', subsets: ['latin'], weight: ['400', '500'], display: 'swap' });

const description = 'See where same-day S&P 500 options are likely to make dealers hedge, by strike and through the session.';

export const metadata: Metadata = {
  title: '0DTE Research',
  description,
  openGraph: { title: '0DTE Research', description, type: 'website' },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${plex.variable} ${plexCondensed.variable}`} suppressHydrationWarning>
      <body className="antialiased" suppressHydrationWarning>
        <QueryProvider>
          <DashboardDataProvider>
            <AppShell>{children}</AppShell>
          </DashboardDataProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
