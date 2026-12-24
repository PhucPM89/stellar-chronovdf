import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://stellar-chronovdf.vercel.app"),
  title: "ChronoVDF — Physical elapsed time on-chain. Zero Oracles.",
  description:
    "Native Protocol 25 BN254 Fr MinRoot Verifiable Delay Function on Stellar Protocol 30: unbiasable randomness beacons & zero-committee Time-Lock Capsules.",
  openGraph: {
    title: "ChronoVDF — Native BN254 Fr MinRoot Physical-Time Cryptography",
    description:
      "Sequential 5th-root proving vs ~127x faster native on-chain fr_pow(y, 5) verification on Stellar Protocol 30.",
    images: [{ url: "/poster.jpg", width: 1920, height: 1080, alt: "ChronoVDF Keynote Poster" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "ChronoVDF — Physical Time On-Chain on Stellar P30",
    images: ["/poster.jpg"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500;600&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="min-h-screen bg-[#050811] text-white antialiased selection:bg-teal-400/25 selection:text-white">
        {children}
      </body>
    </html>
  );
}
