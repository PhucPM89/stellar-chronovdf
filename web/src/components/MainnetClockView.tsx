"use client";

import { useEffect, useState } from "react";
import { Radio, RefreshCw, ExternalLink } from "lucide-react";

interface LedgerRec {
  sequence: number;
  hash: string;
  closedAt: string;
  txCount: number;
  protocolVersion: number;
  derivedSeedFr: string;
}

interface ClockData {
  source: string;
  avgLedgerSec: number;
  latestLedger: LedgerRec | null;
  ledgers: LedgerRec[];
}

export default function MainnetClockView() {
  const [data, setData] = useState<ClockData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/mainnet/ledger-clock", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to fetch live Mainnet ledgers");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="chrono-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.2em] text-teal-400 mb-2">
            <Radio className="w-3.5 h-3.5" />
            Live Stellar Public Mainnet Entropy Feed (horizon.stellar.org)
          </div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            Mainnet Ledger Hash → Unbiasable VDF Seed Bridge
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Raw Stellar ledger hashes close every ~{data?.avgLedgerSec ?? 5.2}s and can be subtly biased by last-revealer validators. Passing each live Mainnet ledger hash into ChronoVDF&apos;s canonical BN254 Fr seed <code className="text-teal-300">SHA-256(hash) mod r</code> + sequential 5th-root delay eliminates bias completely.
          </p>
        </div>

        <button
          onClick={load}
          disabled={loading}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-teal-500 text-white text-xs font-bold inline-flex items-center gap-2 shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Mainnet Ledgers
        </button>
      </div>

      {error && (
        <div className="chrono-card p-4 border-rose-500/40 text-xs font-mono text-rose-200">
          {error} — click Refresh Mainnet Ledgers to retry.
        </div>
      )}

      {!data && loading && (
        <div className="chrono-card p-8 text-center text-xs font-mono text-slate-400">
          Streaming live Stellar Public Mainnet ledgers from horizon.stellar.org…
        </div>
      )}

      {data && (
        <div className="chrono-card p-6">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-800 text-slate-500">
                  <th className="py-2 pr-4">MAINNET LEDGER</th>
                  <th className="py-2 pr-4">PROTOCOL</th>
                  <th className="py-2 pr-4">TXS</th>
                  <th className="py-2 pr-4">RAW LEDGER HASH</th>
                  <th className="py-2">CANONICAL BN254 Fr SEED x₀</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {data.ledgers.map((l) => (
                  <tr key={l.sequence} className="text-slate-300">
                    <td className="py-2.5 pr-4 font-bold text-white">
                      <a
                        href={`https://stellar.expert/explorer/public/ledger/${l.sequence}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-300 hover:text-blue-200 inline-flex items-center gap-1"
                      >
                        #{l.sequence} <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                    <td className="py-2.5 pr-4">P{l.protocolVersion}</td>
                    <td className="py-2.5 pr-4">{l.txCount}</td>
                    <td className="py-2.5 pr-4 text-slate-400">{l.hash.slice(0, 16)}…</td>
                    <td className="py-2.5 text-teal-300">0x{l.derivedSeedFr.slice(0, 28)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
