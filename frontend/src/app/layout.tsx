import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'VideoConfPro', template: '%s · VideoConfPro' },
  description: 'Платформа відеоконференцій для онлайн-зустрічей і спільної роботи.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="uk"><body>{children}</body></html>;
}
