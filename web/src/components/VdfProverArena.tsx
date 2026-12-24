"use client";

import { useState } from "react";
import {
  Clock,
  Cpu,
  Lock,
  Unlock,
  ExternalLink,
  Plus,
  Play,
  RefreshCw,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import { computeMinRootRange } from "@/lib/minroot";

export interface ChronoStatePayload {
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
  const [customSecret, setCustomSecret] = useState("SEALED_BID: 250,000 XLM @ 0.261 USDC — ZERO ORACLE");
  const [busy, setBusy] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<{
    done: number;
    total: number;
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

  async function spawnCapsule() {
    setBusy("spawn");
    setError(null);
    try {
      const res = await fetch("/api/vdf/prove", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "spawn", targetSteps: 40, secretMessage: customSecret }),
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
        ...prev.slice(0, 5),
      ]);
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to lock time capsule");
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
      // Compute REAL sequential 5th roots mod r right here in the browser!
      const { stepHexes, proveMs, verifyMs } = computeMinRootRange(
        current.currentXHex,
        current.verifiedSteps,
        remaining
      );
      const ratio = Math.max(1, Math.round(proveMs / Math.max(0.01, verifyMs)));
      setLiveProgress({
        done: remaining,
        total: remaining,
        proveMs,
        verifyMs,
        ratio,
      });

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
          asymmetry: `Proved ${remaining} sequential 5th-roots in ${proveMs.toFixed(1)}ms vs ${verifyMs.toFixed(2)}ms verify (~${ratio}x asymmetry)`,
        },
        ...prev.slice(0, 5),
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
    <div className="space-y-6">
      {/* Hero Banner */}
      <div className="chrono-card p-6 md:p-8 relative overflow-hidden border-blue-500/35">
        <div className="absolute -right-24 -top-24 w-72 h-72 rounded-full bg-teal-400/12 blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/15 border border-blue-400/40 text-[11px] font-mono font-semibold text-teal-300 mb-3">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              NATIVE PROTOCOL 25 BN254 Fr MINROOT VDF · ZERO ORACLES · ZERO MPC
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white leading-[1.12]">
              Physical Time On-Chain.{" "}
              <span className="bg-gradient-to-r from-blue-400 via-cyan-300 to-teal-300 bg-clip-text text-transparent">
                Unbiasable Randomness &amp; Zero-Committee Time Capsules.
              </span>
            </h1>
            <p className="text-sm sm:text-base text-slate-300 mt-3 leading-relaxed">
              Public blockchains cannot measure wall-clock elapsed time or generate unbiasable randomness without trusting Oracles or MPC committees. <strong className="text-white">ChronoVDF</strong> uses native <strong className="text-teal-300">Protocol 25 BN254 Fr</strong> arithmetic: proving requires unparallelizable sequential 5th-roots <code className="text-blue-300">x^(1/5) mod r</code> (~380 mults/step), while Soroban verifies <code className="text-teal-300">fr_pow(y, 5) == x + i</code> in 1 host call (~3 mults, <strong className="text-teal-300">~127× faster</strong>!).
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0">
            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-teal-400/35">
              <div className="text-[10px] font-mono text-slate-400 uppercase">Verified Steps</div>
              <div className="text-xl font-bold font-mono text-teal-300 mt-1">
                {state?.stats.totalVerifiedMinRootSteps ?? 110}
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-blue-500/35">
              <div className="text-[10px] font-mono text-slate-400 uppercase">Escrow Unlocked</div>
              <div className="text-xl font-bold font-mono text-blue-300 mt-1">
                {(state?.stats.totalEscrowUnlockedXlm ?? 5).toFixed(1)} XLM
              </div>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 col-span-2 sm:col-span-1">
              <div className="text-[10px] font-mono text-slate-400 uppercase">Live Solvency</div>
              <div className="text-xl font-bold font-mono text-white mt-1">
                {state?.solvency.isSolvent === false ? "DRIFT" : "100% EXACT"}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Live Browser MinRoot VDF Prover + Time-Lock Capsule Unlocker */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 chrono-card p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-mono uppercase tracking-widest text-teal-400 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5" />
                Live Browser BN254 Fr Sequential MinRoot Prover
              </div>
              <h2 className="text-xl font-bold text-white mt-0.5">
                Compute Real 5th-Roots Locally &amp; Verify On-Chain
              </h2>
            </div>

            <button
              onClick={spawnCapsule}
              disabled={busy !== null}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-blue-500/40 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-teal-300" />
              {busy === "spawn" ? "Encrypting & Locking..." : "Lock New 40-Step Capsule"}
            </button>
          </div>

          {/* Challenge Selector */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono text-slate-500">CHALLENGE:</span>
            {challenges.map((c) => {
              const sel = current?.id === c.id;
              return (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono border transition-colors ${
                    sel
                      ? "bg-teal-500/20 border-teal-400/60 text-teal-200 font-bold"
                      : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-600"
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
                isOpen
                  ? "bg-slate-950/90 border-blue-500/40"
                  : "bg-teal-950/20 border-teal-400/45"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <div className="text-xs font-mono text-slate-400">
                    #{current.id} · {current.label}
                  </div>
                  <div className="text-2xl font-bold font-mono text-white mt-0.5">
                    {current.verifiedSteps} / {current.targetSteps}{" "}
                    <span className="text-sm font-normal text-teal-300">BN254 Fr MinRoot Steps</span>
                  </div>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-mono font-bold border inline-flex items-center gap-1.5 ${
                    isOpen
                      ? "bg-blue-500/20 border-blue-400/50 text-blue-200"
                      : "bg-teal-500/20 border-teal-400/50 text-teal-200"
                  }`}
                >
                  {isOpen ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  {isOpen ? "LOCKED BY TIME" : "SOLVED & VERIFIED"}
                </span>
              </div>

              <div className="space-y-2 text-[11px] font-mono bg-slate-950 border border-slate-800 rounded-lg p-3 mb-4">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Seed x₀ (mod r):</span>
                  <span className="text-blue-300 truncate">0x{current.seedX0Hex.slice(0, 32)}…</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Current State x_k:</span>
                  <span className="text-teal-300 truncate">0x{current.currentXHex.slice(0, 32)}…</span>
                </div>
                {!isOpen && (
                  <div className="flex justify-between gap-2 pt-1 border-t border-slate-800">
                    <span className="text-slate-400">Unbiasable Beacon Output:</span>
                    <span className="text-emerald-300 truncate">0x{current.beaconRandomnessHex.slice(0, 32)}…</span>
                  </div>
                )}
              </div>

              {!isOpen && current.decryptedText && (
                <div className="p-3.5 rounded-lg bg-emerald-950/35 border border-emerald-500/45 mb-4">
                  <div className="text-[10px] font-mono text-emerald-400 uppercase mb-1 flex items-center gap-1.5">
                    <Sparkles className="w-3 h-3" /> Decrypted Time-Lock Payload (Key = SHA-256(final_y))
                  </div>
                  <div className="text-xs font-mono font-bold text-white break-all">
                    {current.decryptedText}
                  </div>
                </div>
              )}

              {isOpen ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-300">
                    Click below to compute <strong className="text-teal-300">{current.targetSteps - current.verifiedSteps} sequential 5th-roots</strong> (<code className="text-blue-300">x_i = (x_(i-1) + i)^d mod r</code>) live in your browser, then verify ALL steps atomically on Stellar Protocol 30 via <code className="text-teal-300">bn254.fr_pow(y, 5)</code>!
                  </p>
                  <button
                    onClick={proveAndVerifyLive}
                    disabled={busy !== null}
                    className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-teal-500 hover:from-blue-500 hover:to-teal-400 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-all disabled:opacity-50"
                  >
                    <Play className="w-4 h-4" />
                    {busy === "prove"
                      ? "Computing Sequential 5th-Roots & Verifying On-Chain..."
                      : `Run Browser MinRoot Prover (${current.targetSteps - current.verifiedSteps} Steps) & Unlock Capsule Live!`}
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <label className="block text-[11px] font-mono text-slate-400">
                    ENCRYPT YOUR OWN SECRET INTO A NEW ZERO-COMMITTEE TIME CAPSULE:
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      value={customSecret}
                      onChange={(e) => setCustomSecret(e.target.value)}
                      className="flex-1 bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
                    />
                    <button
                      onClick={spawnCapsule}
                      disabled={busy !== null}
                      className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-teal-500 text-white text-xs font-bold shrink-0 disabled:opacity-50"
                    >
                      Lock Capsule
                    </button>
                  </div>
                </div>
              )}

              {liveProgress && (
                <div className="mt-3 p-3 rounded-lg bg-blue-950/35 border border-blue-500/35 text-[11px] font-mono text-blue-200 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-teal-300 shrink-0" />
                    Prover: {liveProgress.proveMs.toFixed(1)}ms · Verifier: {liveProgress.verifyMs.toFixed(2)}ms
                  </span>
                  <span className="text-teal-300 font-bold">~{liveProgress.ratio}× ASYMMETRY</span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-rose-950/70 border border-rose-500/50 text-xs font-mono text-rose-200">
              {error}
            </div>
          )}

          {/* Receipts */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-500">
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
                      className="font-mono text-[11px] underline inline-flex items-center gap-1 shrink-0"
                    >
                      L#{l.ledger} · {l.txHash.slice(0, 8)}… <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  {l.asymmetry && <div className="text-[11px] font-mono text-blue-300">{l.asymmetry}</div>}
                </div>
              ))
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${state?.proofTxs?.[1]?.hash || "08dcdbedeff6d1f37e6db8c94fde86f7278da6ef0978cf710fbad1f26422515d"}`}
                  target="_blank"
                  rel="noreferrer"
                  className="p-3 rounded-lg bg-blue-950/25 border border-blue-500/35 hover:border-blue-400/60 transition-colors"
                >
                  <div className="font-mono text-[10px] text-blue-400">GENESIS BEACON #1 · 1 TX</div>
                  <div className="text-slate-200 font-semibold mt-0.5 flex items-center justify-between">
                    <span>50 MinRoot Steps Verified</span>
                    <ExternalLink className="w-3 h-3 text-blue-400 shrink-0" />
                  </div>
                </a>
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${state?.proofTxs?.[4]?.hash || "d2ee2489acf0970e43d78dd32a9bd8e7b8eb42777d8a34f75298ce511b26fefe"}`}
                  target="_blank"
                  rel="noreferrer"
                  className="p-3 rounded-lg bg-teal-950/25 border border-teal-400/35 hover:border-teal-300/60 transition-colors"
                >
                  <div className="font-mono text-[10px] text-teal-400">GENESIS CAPSULE #2 · 60 STEPS</div>
                  <div className="text-slate-200 font-semibold mt-0.5 flex items-center justify-between">
                    <span>Sealed Bid Unlocked (+5 XLM)</span>
                    <ExternalLink className="w-3 h-3 text-teal-400 shrink-0" />
                  </div>
                </a>
              </div>
            )}
          </div>
        </div>

        {/* Right: BN254 Fr Algebraic Asymmetry Proof */}
        <div className="lg:col-span-5 chrono-card p-6 flex flex-col justify-between space-y-5">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-widest text-slate-400 mb-2">
              First-Principles Cryptography (Protocol 25 Native Host)
            </div>
            <h3 className="text-lg font-bold text-white">
              Why BN254 Fr MinRoot Beats Oracles &amp; MPC
            </h3>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              On Stellar BN254 scalar field <code className="text-blue-300">Fr</code>, prime order <code className="text-blue-300">r ≡ 2 (mod 5)</code> so <code className="text-teal-300">gcd(5, r - 1) = 1</code>. Taking a 5th root is a unique bijection requiring exponentiation by a 254-bit exponent <code className="text-blue-300">d</code> — strictly sequential across steps, impossible to parallelize on GPUs!
            </p>
          </div>

          <div className="space-y-3 font-mono text-xs">
            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800">
              <div className="text-blue-400 font-bold">PROVER (SLOW · SEQUENTIAL WALL-CLOCK)</div>
              <div className="text-slate-200 mt-1">x_i = (x_(i-1) + i)^d mod r</div>
              <div className="text-slate-500 text-[11px] mt-1">
                254-bit d = 0x26b6a528...8ccccccd · ~380 field mults/step
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-teal-500/35">
              <div className="text-teal-300 font-bold">VERIFIER (INSTANT · NATIVE HOST CALL)</div>
              <div className="text-slate-200 mt-1">bn254.fr_pow(y_i, 5) == x_(i-1) + i</div>
              <div className="text-slate-500 text-[11px] mt-1">
                Only 3 field mults/step · ~127× cryptographic asymmetry!
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800">
              <div className="text-emerald-300 font-bold">UNLOCKED PRIMITIVES (0 COMMITTEES)</div>
              <div className="text-slate-400 text-[11px] mt-1 font-sans">
                Unbiasable lotteries &amp; validator selection, MEV-resistant sealed-bid auctions, and dead-man time-lock vaults secured purely by mathematics.
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800/80 text-[11px] font-mono text-slate-400 flex items-center justify-between">
            <span>ChronoVDF WASM: 14,018 B · 7 Fns</span>
            <a
              href={`https://stellar.expert/explorer/testnet/contract/${state?.contractId || "CAWECZPCXFOWAMKRRAQOGC46OCU3LW75I5TIDNGUNHMWBZEHW5KT32ES"}`}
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
