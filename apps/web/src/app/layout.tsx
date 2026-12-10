import type { Metadata } from 'next';
import '@fontsource-variable/radio-canada-big';
import '@fontsource-variable/wix-madefor-display';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'Orbit',
  description:
    'Projects, tasks and customer communication in one place — email and WhatsApp sent from the task that needed them.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
