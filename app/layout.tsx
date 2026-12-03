import '@/styles/globals.css'
import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { Providers } from './providers'

const geistSans = localFont({
  src: './fonts/Geist.ttf',
  variable: '--font-geist-sans',
  weight: '100 900',
  style: 'normal',
  preload: false,
})

const geistMono = localFont({
  src: './fonts/GeistMono.ttf',
  variable: '--font-geist-mono',
  weight: '100 900',
  style: 'normal',
  preload: false,
})

export const metadata: Metadata = {
  title: 'wXTM Bridge',
  description: 'Bridge between Tari and Ethereum',
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en">
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased flex flex-col items-center justify-center bg-[url('/background.png')]
        bg-no-repeat bg-cover min-h-screen bg-center`}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
