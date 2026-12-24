import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ChronoVDF — Native BN254 Fr MinRoot Physical-Time Cryptography on Stellar Protocol 30",
  description:
    "Unbiasable Randomness Beacon & Zero-Committee Time-Lock Capsules powered by native Protocol 25 BN254 Fr MinRoot VDF verification.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased selection:bg-teal-500/30 selection:text-teal-100">
        {children}
      </body>
    </html>
  );
}
