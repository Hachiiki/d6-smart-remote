import type { Metadata, Viewport } from 'next';
import { Figtree } from 'next/font/google';
import './globals.css';

const face = Figtree({ subsets: ['latin'], variable: '--font-face' });

export const metadata: Metadata = {
  title: 'D6 Smart Remote',
  description: 'Control your D6 Android TV Stick from any browser.',
  applicationName: 'D6 Smart Remote',
  manifest: '/manifest.webmanifest',
  robots: {
    index: false,
    follow: false,
  },
  appleWebApp: {
    capable: true,
    title: 'D6 Smart Remote',
    statusBarStyle: 'default',
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eef0f2' },
    { media: '(prefers-color-scheme: dark)', color: '#0f1012' },
  ],
  colorScheme: 'light dark',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={face.variable}>
      <body>{children}</body>
    </html>
  );
}
