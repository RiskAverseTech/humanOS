import type { Metadata, Viewport } from 'next'
import { PwaRegister } from '@/components/providers/pwa-register'
import '@/styles/globals.css'

export const metadata: Metadata = {
  title: 'HumanOS',
  description: 'Private community platform for notes, documents, and AI',
  applicationName: 'HumanOS',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'HumanOS',
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: '/favicon.svg',
    shortcut: '/favicon.svg',
    apple: '/icons/icon-192.png',
  },
}

export const viewport: Viewport = {
  themeColor: '#2563eb',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body>
        {children}
        <PwaRegister />
      </body>
    </html>
  )
}
