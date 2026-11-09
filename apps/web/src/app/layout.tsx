import type { Metadata } from 'next';
import { Inter, IBM_Plex_Mono } from 'next/font/google';
import './globals.css';
import { Providers } from './providers';

/*
 * Two faces, doing two different jobs.
 *
 * Inter for the interface: it was drawn for screens at small sizes, which is
 * most of this product — dense tables, sidebars, badges. The system stack it
 * replaces is why every admin tool looks like every other admin tool.
 *
 * IBM Plex Mono for anything you read as a value rather than as prose: issue
 * keys, counts, dates, rates. Tabular figures line up in columns, and a key
 * like FNP-107 reads as an identifier you can quote, not as a word.
 *
 * Self-hosted through next/font rather than a stylesheet link, so there is no
 * network round trip before first paint and no flash of the fallback.
 */
const sans = Inter({
  subsets: ['latin'],
  variable: '--font-sans-loaded',
  display: 'swap',
});

const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono-loaded',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Orbit',
  description:
    'Projects, tasks and customer communication in one place — email and WhatsApp sent from the task that needed them.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`} suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
