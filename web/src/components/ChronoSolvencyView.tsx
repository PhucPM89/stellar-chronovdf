"use client";

import { ExternalLink, ShieldCheck, Clock, Unlock } from "lucide-react";
import type { ChronoStatePayload } from "./VdfProverArena";

export default function ChronoSolvencyView({ state }: { state: ChronoStatePayload | null }) {
  if (!state) {
    return (
      <div className="chrono-card p-8 text-center text-sm text-slate-400">
        Loading live Protocol 30 Testnet contract state...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="chrono-card p-5 border-emerald-500/35">
          <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-2">
            <span>CONTRACT SOLVENCY</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-300">
            {state.solvency.isSolvent ? "100% SOLVENT" : "DRIFT"}
          </div>
          <div className="text-xs font-mono text-slate-400 mt-1.5">
            Live SAC: {state.solvency.liveXlm.toFixed(2)} XLM · Accounted: {state.solvency.accountedXlm.toFixed(2)} XLM
          </div>
        </div>

        <div className="chrono-card p-5 border-teal-400/35">
          <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-2">
            <span>TOTAL MINROOT STEPS VERIFIED</span>
            <Clock className="w-4 h-4 text-teal-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-teal-300">
            {state.stats.totalVerifiedMinRootSteps} Steps
          </div>
          <div className="text-xs font-mono text-slate-400 mt-1.5">
            {state.stats.solvedCount} / {state.stats.challengeCount} Rounds Solved On-Chain
          </div>
        </div>

        <div className="chrono-card p-5 border-blue-500/35">
          <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-2">
            <span>BOUNTIES &amp; ESCROW RELEASED</span>
            <Unlock className="w-4 h-4 text-blue-400" />
          </div>
          <div className="text-2xl font-bold font-mono text-blue-300">
            {(state.stats.totalBountiesPaidXlm + state.stats.totalEscrowUnlockedXlm).toFixed(2)} XLM
          </div>
          <div className="text-xs font-mono text-slate-400 mt-1.5">
            {state.stats.totalBountiesPaidXlm.toFixed(2)} XLM Solver · {state.stats.totalEscrowUnlockedXlm.toFixed(2)} XLM Escrow
          </div>
        </div>
      </div>

      <div className="chrono-card p-6">
        <h3 className="text-base font-bold text-white mb-4">
          Verified Protocol 30 Proof Transactions ({state.contractId})
        </h3>
        <div className="space-y-2">
          {state.proofTxs.map((tx) => (
            <div
              key={tx.hash}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-slate-950/90 border border-slate-800 text-xs"
            >
              <span className="text-slate-200">{tx.label}</span>
              <div className="flex items-center gap-3 font-mono shrink-0">
                <span className="text-slate-500">L#{tx.ledger}</span>
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${tx.hash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-teal-300 hover:text-teal-200 inline-flex items-center gap-1"
                >
                  {tx.hash.slice(0, 10)}…{tx.hash.slice(-6)} <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
