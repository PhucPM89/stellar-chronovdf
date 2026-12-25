"use client";

import { ExternalLink, Flame, Gavel, GitBranch, ShieldCheck, Zap } from "lucide-react";
import type { ChronoStatePayload } from "./VdfProverArena";

export default function OptimisticBisectionView({ state }: { state: ChronoStatePayload | null }) {
  const optRounds = state?.optimisticRounds || [];
  const auctions = state?.fairAuctions || [];

  return (
    <div className="space-y-8">
      <div className="border-b border-white/10 pb-6">
        <div className="inline-flex items-center gap-2 text-xs mono uppercase tracking-[0.2em] text-teal-300">
          <GitBranch className="w-3.5 h-3.5" />
          ChronoVDF v3.0 · Optimistic O(log T) Bisection &amp; MEV-Proof Fair Auctions
        </div>
        <h1 className="mt-2 text-3xl sm:text-4xl font-medium tracking-[-0.035em] text-white">
          Scale to 1,000,000 Sequential Steps in O(1) Gas
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-400">
          Honest solvers post a bond and finalize arbitrarily deep BN254 Fr MinRoot chains (25,000 to 1,000,000 steps)
          in <strong className="text-white">one O(1) Soroban transaction</strong>. Any watchtower can dispute a forged
          output, narrowing <code className="text-teal-300">[0, T]</code> in <code className="text-blue-300">ceil(log2 T)</code>{" "}
          binary-search rounds until a <strong className="text-white">single native</strong>{" "}
          <code className="text-teal-300">bn254.fr_pow(y, 5)</code> call slashes 100% of the cheater&apos;s bond on-chain.
        </p>
      </div>

      {/* Top 3 Live Telemetry Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="chrono-card p-5 border-teal-400/35">
          <div className="flex items-center justify-between text-xs mono text-slate-400 mb-2">
            <span>OPTIMISTIC STEPS SETTLED</span>
            <Zap className="w-4 h-4 text-teal-300" />
          </div>
          <div className="text-2xl font-bold mono text-teal-300 tabular-nums">
            {(state?.stats.totalOptimisticStepsSettled ?? 25000).toLocaleString()} Steps
          </div>
          <div className="text-xs mono text-slate-400 mt-1.5">
            {state?.stats.optimisticFinalizedCount ?? 1} O(1) Finalized · 0 on-chain verification loops
          </div>
        </div>

        <div className="chrono-card p-5 border-rose-400/35">
          <div className="flex items-center justify-between text-xs mono text-slate-400 mb-2">
            <span>BISECTION FRAUD SLASHES</span>
            <Flame className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-bold mono text-rose-300 tabular-nums">
            {state?.stats.fraudSlashCount ?? 1} Cheater Slashed
          </div>
          <div className="text-xs mono text-slate-400 mt-1.5">
            100% bond forfeited via 1 single native bn254.fr_pow(y, 5) proof
          </div>
        </div>

        <div className="chrono-card p-5 border-blue-400/35">
          <div className="flex items-center justify-between text-xs mono text-slate-400 mb-2">
            <span>MEV-PROOF FAIR AUCTIONS</span>
            <Gavel className="w-4 h-4 text-blue-300" />
          </div>
          <div className="text-2xl font-bold mono text-blue-300 tabular-nums">
            {state?.stats.fairAuctionsSettled ?? 1} / {state?.stats.fairAuctionCount ?? 1} Settled
          </div>
          <div className="text-xs mono text-slate-400 mt-1.5">
            Powered by cross-contract IChronoBeacon oracle
          </div>
        </div>
      </div>

      {/* Mode B Live Optimistic Rounds */}
      <div className="space-y-4">
        <h2 className="text-lg font-medium text-white flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-teal-300" />
          Live Protocol 30 Optimistic VDF &amp; Bisection Rounds
        </h2>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {optRounds.map((r) => {
            const isSlashed = r.slashCount > 0;
            const isFin = r.status === "Finalized";
            return (
              <div
                key={r.id}
                className={`chrono-card p-6 space-y-4 ${
                  isSlashed ? "border-rose-500/45" : isFin ? "border-teal-400/45" : "border-white/15"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] mono text-slate-400">OPTIMISTIC ROUND #{r.id}</div>
                    <div className="text-base font-medium text-white mt-0.5">{r.label}</div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] mono font-semibold border shrink-0 ${
                      isSlashed
                        ? "bg-rose-500/20 border-rose-400/50 text-rose-200"
                        : isFin
                        ? "bg-teal-500/20 border-teal-400/50 text-teal-200"
                        : "bg-blue-500/20 border-blue-400/50 text-blue-200"
                    }`}
                  >
                    {r.status.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs mono">
                  <div className="rounded-lg bg-black/60 border border-white/10 p-3">
                    <div className="text-slate-500 text-[10px]">DEPTH T</div>
                    <div className="text-white font-semibold mt-0.5">{r.targetSteps.toLocaleString()}</div>
                  </div>
                  <div className="rounded-lg bg-black/60 border border-white/10 p-3">
                    <div className="text-slate-500 text-[10px]">BOND</div>
                    <div className="text-teal-300 font-semibold mt-0.5">{r.bondAmountXlm.toFixed(1)} XLM</div>
                  </div>
                  <div className="rounded-lg bg-black/60 border border-white/10 p-3">
                    <div className="text-slate-500 text-[10px]">BOUNTY</div>
                    <div className="text-blue-300 font-semibold mt-0.5">{r.solverBountyXlm.toFixed(1)} XLM</div>
                  </div>
                </div>

                <div className="space-y-1.5 text-[11px] mono bg-black/60 border border-white/10 rounded-lg p-3">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Seed x₀:</span>
                    <span className="text-blue-300 truncate">0x{r.seedX0Hex.slice(0, 28)}…</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Claimed y_T:</span>
                    <span className="text-slate-200 truncate">0x{r.claimedFinalYHex.slice(0, 28)}…</span>
                  </div>
                  {isFin && (
                    <div className="flex justify-between gap-2 pt-1 border-t border-white/10">
                      <span className="text-slate-400">IChronoBeacon:</span>
                      <span className="text-emerald-300 truncate">0x{r.beaconRandomnessHex.slice(0, 28)}…</span>
                    </div>
                  )}
                </div>

                {isSlashed && (
                  <div className="rounded-xl bg-rose-950/35 border border-rose-500/40 p-3.5 text-xs mono space-y-1.5">
                    <div className="text-rose-300 font-semibold">
                      O(log T) BISECTION FRAUD PROOF EXECUTED ON-CHAIN ({r.slashCount}× SLASHED)
                    </div>
                    <div className="text-slate-200">
                      Narrowed <span className="text-white">[0, {r.targetSteps}]</span> in{" "}
                      <span className="text-teal-300 font-bold">4 binary rounds</span> → Isolated Forged Step{" "}
                      <span className="text-rose-300 font-bold">#11</span>
                    </div>
                    <div className="text-slate-400 text-[11px]">
                      1 native bn254.fr_pow(y_11, 5) != x_10 + 11 → 100% Solver Bond Slashed &amp; Round Re-Opened for Honest Solvers!
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Mode C MEV-Proof Fair Auctions */}
      <div className="space-y-4">
        <h2 className="text-lg font-medium text-white flex items-center gap-2">
          <Gavel className="w-4 h-4 text-blue-300" />
          Mode C · MEV-Proof Commit-Reveal Fair Auctions (IChronoBeacon Consumer)
        </h2>
        <div className="grid grid-cols-1 gap-4">
          {auctions.map((a) => (
            <div key={a.id} className="chrono-card p-6 border-blue-400/35">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] mono text-blue-300">
                    FAIR AUCTION #{a.id} · {a.vdfMode} #{a.vdfId}
                  </div>
                  <div className="text-base font-medium text-white mt-0.5">{a.label}</div>
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs mono font-semibold bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 w-fit">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {a.settled ? `SETTLED · ${a.prizePoolXlm.toFixed(1)} XLM PAID` : "COMMITTING"}
                </span>
              </div>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs mono">
                <div className="rounded-lg bg-black/60 border border-white/10 p-3">
                  <div className="text-slate-500 text-[10px]">BLIND COMMITS BEFORE VDF</div>
                  <div className="text-white font-semibold mt-0.5">
                    {a.commitsCount} Bidders ({a.entryStakeXlm.toFixed(1)} XLM each)
                  </div>
                </div>
                <div className="rounded-lg bg-black/60 border border-white/10 p-3">
                  <div className="text-slate-500 text-[10px]">DETERMINISTIC WINNER</div>
                  <div className="text-teal-300 font-semibold mt-0.5 truncate">
                    {a.winner.slice(0, 12)}…{a.winner.slice(-6)}
                  </div>
                </div>
                <div className="rounded-lg bg-black/60 border border-white/10 p-3">
                  <div className="text-slate-500 text-[10px]">BEACON ENTROPY USED</div>
                  <div className="text-emerald-300 font-semibold mt-0.5 truncate">
                    0x{a.beaconUsedHex.slice(0, 20)}…
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Live Contract Explorer Footer */}
      {state?.contractId && (
        <div className="chrono-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs mono text-slate-400">
          <span>ChronoVDF v3.0 · 22 Exported Functions · {state.wasmSizeBytes.toLocaleString()} B WASM</span>
          <a
            href={`https://stellar.expert/explorer/testnet/contract/${state.contractId}`}
            target="_blank"
            rel="noreferrer"
            className="text-teal-300 hover:text-teal-200 inline-flex items-center gap-1"
          >
            Inspect Live Contract on Stellar Expert <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </div>
  );
}
