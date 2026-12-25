"use client";

import { useState } from "react";
import {
  Cpu,
  Lock,
  Unlock,
  ExternalLink,
  Plus,
  Play,
  RefreshCw,
  CheckCircle2,
  Sparkles,
  Radio,
} from "lucide-react";
import { computeMinRootRange } from "@/lib/minroot";
import { DEPLOYMENT } from "@/lib/deployment";

export interface ChronoStatePayload {
  version?: string;
  network: string;
  ledgerSequence: number;
  contractId: string;
  wasmSizeBytes: number;
  stats: {
    challengeCount: number;
    solvedCount: number;
    totalVerifiedMinRootSteps: number;
    totalBountiesPaidXlm: number;
    totalEscrowUnlockedXlm: number;
    optimisticRoundCount?: number;
    optimisticFinalizedCount?: number;
    totalOptimisticStepsSettled?: number;
    fraudSlashCount?: number;
    k16BisectionTurns?: number;
    batchDexCount?: number;
    fairAuctionCount?: number;
    fairAuctionsSettled?: number;
  };
  batchDex1?: {
    id: number;
    label: string;
    cleared: boolean;
    clearingPrice: number;
    matchedVolume: number;
    ordersCount: number;
    vdfRoundId: number;
  } | null;
  vdfTimeLockAccounts?: {
    unlockedRound1: {
      contractId: string;
      roundId: number;
      unlocked: boolean;
      beaconHex: string | null;
    };
    lockedCapsule3: {
      contractId: string;
      roundId: number;
      unlocked: boolean;
    };
  };
  solvency: {
    liveXlm: number;
    accountedXlm: number;
    isSolvent: boolean;
  };
  challenges: {
    id: number;
    kind: "RandomnessBeacon" | "TimeLockCapsule";
    label: string;
    seedX0Hex: string;
    currentXHex: string;
    verifiedSteps: number;
    targetSteps: number;
    ciphertextHex: string;
    decryptedText: string | null;
    solverBountyXlm: number;
    lockedEscrowXlm: number;
    status: "Open" | "Solved";
    createdLedger: number;
    solvedLedger: number;
    beaconRandomnessHex: string;
  }[];
  optimisticRounds?: {
    id: number;
    label: string;
    targetSteps: number;
    disputeWindow: number;
    solverBountyXlm: number;
    bondAmountXlm: number;
    status: string;
    slashCount: number;
    seedX0Hex: string;
    claimedFinalYHex: string;
    beaconRandomnessHex: string;
    claimLedger: number;
    finalizedLedger: number;
  }[];
  fairAuctions?: {
    id: number;
    label: string;
    vdfMode: string;
    vdfId: number;
    entryStakeXlm: number;
    prizePoolXlm: number;
    commitsCount: number;
    settled: boolean;
    winner: string;
    beaconUsedHex: string;
  }[];
  proofTxs: { label: string; hash: string; ledger: number }[];
}

interface VdfLog {
  id: string;
  summary: string;
  txHash: string;
  ledger: number;
  explorerUrl: string;
  asymmetry?: string;
}

export default function VdfProverArena({
  state,
  onRefresh,
}: {
  state: ChronoStatePayload | null;
  onRefresh: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [spawnKind, setSpawnKind] = useState<1 | 2>(2);
  const [spawnSteps, setSpawnSteps] = useState<number>(40);
  const [customSecret, setCustomSecret] = useState("SEALED_BID: 250,000 XLM @ 0.261 USDC — ZERO ORACLE");
  const [mainnetSeedNote, setMainnetSeedNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<{
    done: number;
    proveMs: number;
    verifyMs: number;
    ratio: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logs, setLogs] = useState<VdfLog[]>([]);

  const challenges = state?.challenges || [];
  const openList = challenges.filter((c) => c.status === "Open");
  const current =
    challenges.find((c) => c.id === selectedId) ||
    openList[openList.length - 1] ||
    challenges[challenges.length - 1] ||
    null;

  async function spawnChallenge(useMainnetLedger = false) {
    setBusy("spawn");
    setError(null);
    try {
      let seedEntropy: string | undefined;
      if (useMainnetLedger) {
        const mRes = await fetch("/api/mainnet/ledger-clock", { cache: "no-store" });
        if (mRes.ok) {
          const mj = await mRes.json();
          if (mj.latestLedger?.hash) {
            seedEntropy = `MAINNET_L${mj.latestLedger.sequence}:${mj.latestLedger.hash}`;
            setMainnetSeedNote(`Seeded from Mainnet Ledger #${mj.latestLedger.sequence}`);
          }
        }
      }
      const res = await fetch("/api/vdf/prove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "spawn",
          kind: spawnKind,
          targetSteps: spawnSteps,
          secretMessage: customSecret,
          seedEntropy,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
      if (json.challengeId) setSelectedId(json.challengeId);
      setLogs((prev) => [
        {
          id: `${Date.now()}-spawn`,
          summary: json.summary,
          txHash: json.txHash,
          ledger: json.ledger,
          explorerUrl: json.explorerUrl,
        },
        ...prev.slice(0, 6),
      ]);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create challenge");
    } finally {
      setBusy(null);
    }
  }

  async function proveAndVerifyLive() {
    if (!current || current.status !== "Open") return;
    setBusy("prove");
    setError(null);
    try {
      const remaining = current.targetSteps - current.verifiedSteps;
      const { stepHexes, proveMs, verifyMs } = computeMinRootRange(
        current.currentXHex,
        current.verifiedSteps,
        remaining
      );
      const ratio = Math.max(1, Math.round(proveMs / Math.max(0.01, verifyMs)));
      setLiveProgress({ done: remaining, proveMs, verifyMs, ratio });

      const res = await fetch("/api/vdf/prove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          challengeId: current.id,
          stepHexes,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);

      setLogs((prev) => [
        {
          id: `${Date.now()}-verify`,
          summary: json.summary,
          txHash: json.txHash,
          ledger: json.ledger,
          explorerUrl: json.explorerUrl,
          asymmetry: `Local CPU Prover: ${proveMs.toFixed(1)}ms vs Verifier: ${verifyMs.toFixed(2)}ms (~${ratio}x asymmetry)`,
        },
        ...prev.slice(0, 6),
      ]);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "VDF proof verification failed");
    } finally {
      setBusy(null);
    }
  }

  const isOpen = current?.status === "Open";

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <div className="inline-flex items-center gap-2 text-xs mono uppercase tracking-[0.2em] text-teal-300">
            <Cpu className="w-3.5 h-3.5" />
            Live Browser BN254 Fr MinRoot Sequential Prover
          </div>
          <h1 className="mt-2 text-3xl sm:text-4xl font-medium tracking-[-0.035em] text-white">
            Compute Real 5th-Roots Locally &amp; Verify On-Chain
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-400">
            Lock a Zero-Committee Time-Lock Capsule or open an Unbiasable Randomness Beacon seeded directly from Stellar Public Mainnet, run the sequential <code className="text-blue-300">x^(1/5) mod r</code> prover in your browser, and verify every step via Protocol 25 <code className="text-teal-300">bn254.fr_pow(y, 5)</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => spawnChallenge(true)}
            disabled={busy !== null}
            className="px-3.5 py-2.5 rounded-xl border border-teal-400/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-200 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Radio className="w-3.5 h-3.5" />
            Seed From Live Mainnet
          </button>
          <button
            onClick={() => spawnChallenge(false)}
            disabled={busy !== null}
            className="px-4 py-2.5 rounded-xl bg-white hover:bg-stone-200 text-[#050811] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {busy === "spawn" ? "Submitting TX..." : `Create ${spawnKind === 1 ? "Beacon" : "Capsule"} (${spawnSteps}L)`}
          </button>
        </div>
      </div>

      {/* Creation Config Bar */}
      <div className="chrono-card p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 text-xs mono">
          <span className="text-slate-400">MODE:</span>
          <button
            onClick={() => setSpawnKind(2)}
            className={`px-3 py-1.5 rounded-lg border ${
              spawnKind === 2 ? "bg-white text-[#050811] border-white font-semibold" : "border-white/15 text-slate-300"
            }`}
          >
            Time-Lock Capsule
          </button>
          <button
            onClick={() => setSpawnKind(1)}
            className={`px-3 py-1.5 rounded-lg border ${
              spawnKind === 1 ? "bg-white text-[#050811] border-white font-semibold" : "border-white/15 text-slate-300"
            }`}
          >
            Randomness Beacon
          </button>
          <span className="text-slate-400 ml-2">STEPS:</span>
          {[20, 40, 80].map((n) => (
            <button
              key={n}
              onClick={() => setSpawnSteps(n)}
              className={`px-2.5 py-1.5 rounded-lg border ${
                spawnSteps === n ? "bg-teal-400/20 border-teal-400 text-teal-200 font-semibold" : "border-white/10 text-slate-400"
              }`}
            >
              {n}
            </button>
          ))}
        </div>
        {spawnKind === 2 && (
          <input
            value={customSecret}
            onChange={(e) => setCustomSecret(e.target.value)}
            placeholder="Secret payload encrypted by SHA-256(final_y)"
            className="flex-1 lg:max-w-md bg-black/60 border border-white/15 rounded-lg px-3 py-2 text-xs mono text-slate-100"
          />
        )}
      </div>

      {mainnetSeedNote && (
        <div className="text-xs mono text-teal-300 bg-teal-950/30 border border-teal-400/35 rounded-lg px-4 py-2.5">
          {mainnetSeedNote}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 chrono-card p-6 space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] mono text-slate-500">CHALLENGE:</span>
            {challenges.map((c) => {
              const sel = current?.id === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs mono border transition-colors ${
                    sel
                      ? "bg-white text-[#050811] border-white font-semibold"
                      : "bg-white/[0.03] border-white/10 text-slate-400 hover:border-white/25 hover:text-white"
                  }`}
                >
                  #{c.id} · {c.kind === "RandomnessBeacon" ? "BEACON" : "CAPSULE"} · {c.verifiedSteps}/{c.targetSteps}
                </button>
              );
            })}
          </div>

          {current && (
            <div
              className={`p-5 rounded-xl border ${
                isOpen ? "bg-[#091122] border-blue-400/35" : "bg-teal-950/20 border-teal-400/45"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <div className="text-[11px] mono text-slate-400">
                    #{current.id} · {current.label}
                  </div>
                  <div className="tabular-nums text-3xl font-medium text-white mt-1">
                    {current.verifiedSteps} / {current.targetSteps}{" "}
                    <span className="text-sm font-normal text-teal-300">BN254 Fr MinRoot Steps</span>
                  </div>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs mono font-semibold border inline-flex items-center gap-1.5 ${
                    isOpen
                      ? "bg-blue-500/20 border-blue-400/50 text-blue-200"
                      : "bg-teal-500/20 border-teal-400/50 text-teal-200"
                  }`}
                >
                  {isOpen ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {isOpen ? "LOCKED BY TIME" : "SOLVED & VERIFIED"}
                </span>
              </div>

              <div className="space-y-2 text-[11px] mono bg-black/60 border border-white/10 rounded-lg p-3.5 mb-4">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Seed x₀ (mod r):</span>
                  <span className="text-blue-300 truncate">0x{current.seedX0Hex.slice(0, 34)}…</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Current State x_k:</span>
                  <span className="text-teal-300 truncate">0x{current.currentXHex.slice(0, 34)}…</span>
                </div>
                {!isOpen && (
                  <div className="flex justify-between gap-2 pt-1.5 border-t border-white/10">
                    <span className="text-slate-400">Unbiasable Beacon Output:</span>
                    <span className="text-emerald-300 truncate">0x{current.beaconRandomnessHex.slice(0, 34)}…</span>
                  </div>
                )}
              </div>

              {!isOpen && current.decryptedText && (
                <div className="p-3.5 rounded-lg bg-emerald-950/35 border border-emerald-500/45 mb-4">
                  <div className="text-[10px] mono text-emerald-400 uppercase mb-1 flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3" /> Decrypted Time-Lock Payload (Key = SHA-256(final_y))
                  </div>
                  <div className="text-xs mono font-semibold text-white break-all">{current.decryptedText}</div>
                </div>
              )}

              {isOpen ? (
                <button
                  onClick={proveAndVerifyLive}
                  disabled={busy !== null}
                  className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-teal-500 hover:from-blue-500 hover:to-teal-400 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-50"
                >
                  <Play className="w-4 h-4" />
                  {busy === "prove"
                    ? "Computing Sequential 5th-Roots & Verifying On-Chain..."
                    : `Run Browser MinRoot Prover (${current.targetSteps - current.verifiedSteps} Steps) & Verify On-Chain`}
                </button>
              ) : (
                <div className="flex items-center justify-between gap-3 text-xs text-slate-300">
                  <span>Challenge #{current.id} finalized permanently on Stellar Protocol 30.</span>
                  <button
                    onClick={() => spawnChallenge(false)}
                    disabled={busy !== null}
                    className="px-3.5 py-2 rounded-lg bg-white hover:bg-stone-200 text-[#050811] text-xs font-semibold shrink-0 disabled:opacity-50"
                  >
                    New Challenge
                  </button>
                </div>
              )}

              {liveProgress && (
                <div className="mt-3 p-3 rounded-lg bg-blue-950/35 border border-blue-400/35 text-[11px] mono text-blue-200 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-300 shrink-0" />
                    Prover: {liveProgress.proveMs.toFixed(1)}ms · Verifier: {liveProgress.verifyMs.toFixed(2)}ms
                  </span>
                  <span className="text-teal-300 font-semibold">~{liveProgress.ratio}× ASYMMETRY</span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/70 border border-rose-500/50 text-xs mono text-rose-200">
              {error}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] mono uppercase tracking-wider text-slate-500">
              <span>Live On-Chain VDF Verification Receipts</span>
              <button onClick={onRefresh} className="inline-flex items-center gap-1 text-slate-400 hover:text-white">
                <RefreshCw className="w-3 h-3" /> Sync Ledger
              </button>
            </div>
            {logs.length > 0 ? (
              logs.map((l) => (
                <div
                  key={l.id}
                  className="p-3 rounded-lg bg-teal-950/30 border border-teal-400/40 text-xs text-teal-100 space-y-1"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <span>{l.summary}</span>
                    <a
                      href={l.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mono text-[11px] underline inline-flex items-center gap-1 shrink-0"
                    >
                      L#{l.ledger} · {l.txHash.slice(0, 8)}… <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  {l.asymmetry && <div className="text-[11px] mono text-blue-300">{l.asymmetry}</div>}
                </div>
              ))
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${state?.proofTxs?.[0]?.hash || DEPLOYMENT.proofTxs[0].hash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="p-3 rounded-lg bg-blue-950/25 border border-blue-500/35 hover:border-blue-400/60 transition-colors"
                >
                  <div className="mono text-[10px] text-blue-400">GENESIS BEACON #1 · 1 TX</div>
                  <div className="text-slate-200 font-medium mt-0.5 flex items-center justify-between">
                    <span>50 MinRoot Steps Verified</span>
                    <ExternalLink className="w-3 h-3 text-blue-400 shrink-0" />
                  </div>
                </a>
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${state?.proofTxs?.[1]?.hash || DEPLOYMENT.proofTxs[1].hash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="p-3 rounded-lg bg-teal-950/25 border border-teal-400/35 hover:border-teal-300/60 transition-colors"
                >
                  <div className="mono text-[10px] text-teal-400">GENESIS CAPSULE #2 · 60 STEPS</div>
                  <div className="text-slate-200 font-medium mt-0.5 flex items-center justify-between">
                    <span>Sealed Bid Unlocked (+5 XLM)</span>
                    <ExternalLink className="w-3 h-3 text-teal-400 shrink-0" />
                  </div>
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Right: BN254 Fr Algebraic Asymmetry */}
        <div className="lg:col-span-5 chrono-card p-6 flex flex-col justify-between space-y-5">
          <div>
            <div className="text-[11px] mono uppercase tracking-widest text-slate-400 mb-2">
              Protocol 25 Native Scalar Field Algebra
            </div>
            <h3 className="text-lg font-medium text-white">
              Why BN254 Fr MinRoot Beats Oracles &amp; MPC
            </h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              On Stellar BN254 scalar field <code className="text-blue-300">Fr</code>, <code className="text-blue-300">r ≡ 2 (mod 5)</code> so <code className="text-teal-300">gcd(5, r - 1) = 1</code>. Computing a 5th root is a strictly sequential bijection requiring a 254-bit exponent <code className="text-blue-300">d</code> — GPUs cannot compute step <code className="text-white">i + 1</code> before step <code className="text-white">i</code> finishes.
            </p>
          </div>

          <div className="space-y-3 mono text-xs">
            <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10">
              <div className="text-blue-400 font-semibold">PROVER (SLOW · SEQUENTIAL WALL-CLOCK)</div>
              <div className="text-slate-200 mt-1">x_i = (x_(i-1) + i)^d mod r</div>
              <div className="text-slate-500 text-[11px] mt-1">
                254-bit d = 0x26b6a528...8ccccccd · ~380 field mults/step
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-teal-950/20 border border-teal-400/35">
              <div className="text-teal-300 font-semibold">VERIFIER (INSTANT · NATIVE HOST CALL)</div>
              <div className="text-slate-200 mt-1">bn254.fr_pow(y_i, 5) == x_(i-1) + i</div>
              <div className="text-slate-500 text-[11px] mt-1">
                Only 3 field mults/step · ~127× cryptographic asymmetry
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-black/60 border border-white/10 text-[11px] mono text-slate-400 flex items-center justify-between">
            <span>ChronoVDF v3.0 WASM: {(state?.wasmSizeBytes ?? DEPLOYMENT.contract.wasmSizeBytes).toLocaleString()} B · 22 Fns</span>
            <a
              href={`https://stellar.expert/explorer/testnet/contract/${state?.contractId || DEPLOYMENT.contract.contractId}`}
              target="_blank"
              rel="noreferrer"
              className="text-teal-300 hover:text-teal-200 inline-flex items-center gap-1"
            >
              Verify Contract <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
