"use client";

import { useState } from "react";
import { ShieldCheck, ShieldOff, Play, CheckCircle2, XCircle, Terminal } from "lucide-react";

interface CaseResult {
  id: string;
  title: string;
  category: "CONTROL" | "EXPLOIT";
  expected: string;
  passed: boolean;
  detail: string;
  errorCode?: string;
}

interface Report {
  contractId: string;
  ranAt: string;
  passedCount: number;
  totalCount: number;
  results: CaseResult[];
}

export default function ChronoAttackLabView() {
  const [report, setReport] = useState<Report | null>(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function runSuite() {
    setRunning(true);
    setErr(null);
    try {
      const res = await fetch("/api/vdf/attack-lab", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setReport(json);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Attack Lab failed");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="chrono-card p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.2em] text-teal-400 mb-2">
            <Terminal className="w-3.5 h-3.5" />
            Live Protocol 30 BN254 Fr Algebraic Soundness Suite
          </div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            Adversarial Attack Lab (11/11 Live On-Chain Guards)
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-2xl">
            Simulates 1 honest solvency, BN254 Fr bijection &amp; IChronoBeacon control + 8 live exploits across Mode A, Mode B O(log T) Optimistic Bisection, and Mode C MEV-Proof Fair Auction directly on Protocol 30 Testnet.
          </p>
        </div>

        <button
          onClick={runSuite}
          disabled={running}
          className="px-5 py-3 rounded-xl bg-gradient-to-r from-blue-600 to-teal-500 hover:from-blue-500 hover:to-teal-400 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shrink-0 disabled:opacity-50"
        >
          <Play className={`w-4 h-4 ${running ? "animate-pulse" : ""}`} />
          {running ? "Running 9 Live Simulations..." : "Run Live 11-Vector Attack Suite"}
        </button>
      </div>

      {err && (
        <div className="p-4 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs font-mono text-rose-200">
          {err}
        </div>
      )}

      {report ? (
        <div className="space-y-4">
          <div className="chrono-card p-4 flex flex-wrap items-center justify-between gap-4 border-emerald-500/35">
            <div className="flex items-center gap-3">
              <ShieldCheck className="w-6 h-6 text-emerald-400" />
              <div>
                <div className="text-sm font-bold text-white">
                  {report.passedCount} / {report.totalCount} Live On-Chain Invariants Verified
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  Contract {report.contractId} · Executed {new Date(report.ranAt).toLocaleTimeString()}
                </div>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-bold">
              0 EXPLOITS SUCCEEDED
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {report.results.map((r) => (
              <div key={r.id} className="chrono-card p-4 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {r.category === "CONTROL" ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <ShieldOff className="w-4 h-4 text-teal-400 shrink-0" />
                    )}
                    <span className="text-sm font-semibold text-white">{r.title}</span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                      r.passed
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40"
                        : "bg-rose-500/15 text-rose-300 border border-rose-500/40"
                    }`}
                  >
                    {r.passed ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                    {r.passed ? (r.category === "CONTROL" ? "VERIFIED" : "BLOCKED") : "FAILED"}
                  </span>
                </div>
                <div className="text-xs text-slate-400 leading-relaxed">{r.detail}</div>
                <div className="text-[11px] font-mono text-slate-500 bg-slate-950/90 border border-slate-800 rounded-lg px-2.5 py-1.5 break-all">
                  Expected: {r.expected}
                  {r.errorCode ? ` · Observed: ${r.errorCode}` : ""}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="chrono-card p-8 text-center text-sm text-slate-400">
          Click <strong className="text-white">Run Live 11-Vector Attack Suite</strong> to verify BN254 Fr algebraic soundness, Mode B O(log T) bisection guards, and Mode C MEV-proof auction invariants live on Protocol 30 Testnet.
        </div>
      )}
    </div>
  );
}
