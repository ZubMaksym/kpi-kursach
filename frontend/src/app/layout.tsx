import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/golos-text';
import '@fontsource/ibm-plex-mono/400.css';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'VideoConfPro', template: '%s · VideoConfPro' },
  description: 'Платформа відеоконференцій для онлайн-зустрічей і спільної роботи.',
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export const viewport: Viewport = { themeColor: '#ffffff' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="uk" data-type="software" data-radius="soft" data-buttons="arrow" className="m-enter">
    <body>{children}</body>
  </html>;
}
