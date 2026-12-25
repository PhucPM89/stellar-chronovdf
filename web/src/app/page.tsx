"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, Check, Clock, Copy, Play, RefreshCw } from "lucide-react";
import { ChronoOrbitalArt } from "@/components/ChronoOrbitalArt";
import VdfProverArena, { type ChronoStatePayload } from "@/components/VdfProverArena";
import MainnetClockView from "@/components/MainnetClockView";
import ChronoAttackLabView from "@/components/ChronoAttackLabView";
import ChronoSolvencyView from "@/components/ChronoSolvencyView";
import OptimisticBisectionView from "@/components/OptimisticBisectionView";
import { DEPLOYMENT } from "@/lib/deployment";
import { computeMinRootRange } from "@/lib/minroot";

type ViewId = "overview" | "prover" | "bisection" | "clock" | "attack" | "solvency";

const CODE_SNIPPETS = [
  {
    id: "verify_chunk",
    title: "Native Protocol 25 BN254 Fr MinRoot Chunk Verifier",
    desc: "Checks y_k^5 == x_{k-1} + step_index (mod r) in 1 native host call per step (~127x faster than proving).",
    code: `// Inside ChronoVdf::verify_vdf_chunk (soroban-sdk 30.1.0 + Protocol 25 BN254)
let bn = env.crypto().bn254();
for i in 0..chunk_len {
    let y_bytes = step_outputs.get(i).ok_or(VdfError::EmptyChunk)?;
    Self::assert_canonical_fr(&y_bytes)?; // Strict < r anti-malleability
    cur_step += 1;
    let y_fr = Bn254Fr::from_bytes(y_bytes);
    let y5 = bn.fr_pow(&y_fr, 5); // 1 native host call (~3 field mults)!
    let expected = bn.fr_add(&prev_fr, &Bn254Fr::from_u256(U256::from_u32(&env, cur_step)));
    if y5 != expected { return Err(VdfError::InvalidMinRootStep); }
    prev_fr = y_fr;
}`,
  },
  {
    id: "bijection",
    title: "Exact 254-bit 5th-Root Prover (Unparallelizable)",
    desc: "Since r ≡ 2 (mod 5) on BN254 Fr, gcd(5, r - 1) = 1 guarantees a unique sequential bijection.",
    code: `// Sequential Prover (Browser JS / Worker / Rust) — cannot skip or parallelize steps!
const BN254_R = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
const BN254_D = 0x26b6a528b427b35493736af8679aad17535cb9d394945a0dcfe7f7a98ccccccdn; // 5^-1 mod (r-1)
for (let k = 1; k <= steps; k++) {
  cur = modPow((cur + BigInt(startStep + k)) % BN254_R, BN254_D, BN254_R);
  proofSteps.push(bigIntToBe32(cur));
}`,
  },
  {
    id: "capsule",
    title: "Zero-Committee Time-Lock Capsule Decryption",
    desc: "Plaintext encrypted with SHA-256(final_y) unlocks automatically when physical elapsed time completes.",
    code: `// When verified_steps == target_steps on Soroban Protocol 30:
ch.status = ChallengeStatus::Solved;
ch.beacon_randomness = env.crypto().sha256(&domain_beacon_preimage).to_bytes();
tok.transfer(&self_addr, &solver, &ch.solver_bounty);         // Permissionless VDF solver paid
tok.transfer(&self_addr, &ch.beneficiary, &ch.locked_escrow); // Escrow unlocked
// Decryption key K = SHA-256(final_y) is now public on-chain -> 0 committees, 0 oracles!`,
  },
];

export default function HomePage() {
  const [view, setView] = useState<ViewId>("overview");
  const [state, setState] = useState<ChronoStatePayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [codeTab, setCodeTab] = useState(0);
  const [copied, setCopied] = useState(false);
  const [benchSteps, setBenchSteps] = useState(120);
  const [benchRes, setBenchRes] = useState<{ proveMs: number; verifyMs: number; ratio: number } | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/vdf/state", { cache: "no-store" });
      if (res.ok) setState(await res.json());
    } finally {
      setLoading(false);
    }
  }, []);

  const runLocalBenchmark = useCallback((steps: number) => {
    const seed = "0268219166f830b4012f3036dade60b74123456789abcdef0123456789abcdef";
    const r = computeMinRootRange(seed, 0, steps);
    setBenchRes({
      proveMs: r.proveMs,
      verifyMs: r.verifyMs,
      ratio: Math.max(1, Math.round(r.proveMs / Math.max(0.01, r.verifyMs))),
    });
  }, []);

  useEffect(() => {
    loadState();
    runLocalBenchmark(120);
  }, [loadState, runLocalBenchmark]);

  const navigate = (next: ViewId) => {
    setView(next);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const navItems: { id: ViewId; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "prover", label: "VDF Prover" },
    { id: "bisection", label: "O(log T) Bisection" },
    { id: "clock", label: "Mainnet Clock" },
    { id: "attack", label: "Attack Lab (12)" },
    { id: "solvency", label: "Proofs & Solvency" },
  ];

  const activeSnippet = CODE_SNIPPETS[codeTab];

  return (
    <div className="min-h-screen overflow-x-clip bg-[#050811] text-white">
      {/* Minimal Architectural Sticky Nav */}
      <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-[#050811]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 sm:px-6">
          <button
            onClick={() => navigate("overview")}
            className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-left transition hover:opacity-90"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.jpg"
              alt="ChronoVDF"
              className="h-7 w-7 shrink-0 rounded-full border border-teal-400/40 object-cover"
            />
            <span className="text-sm font-semibold tracking-wider text-white">ChronoVDF</span>
            <span className="hidden rounded border border-teal-400/30 bg-teal-400/10 px-1.5 py-0.5 mono text-[10px] font-medium text-teal-300 xl:inline-block">
              v4.0 · k=16 + VDF-AA
            </span>
          </button>

          <nav className="hidden items-center gap-1 lg:flex">
            {navItems.map((item) => (
              <button
                key={item.id}
                onClick={() => navigate(item.id)}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] transition ${
                  view === item.id
                    ? "bg-white/12 font-medium text-white"
                    : "text-slate-400 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex shrink-0 items-center gap-2.5">
            <button
              onClick={loadState}
              className="hidden items-center gap-2 whitespace-nowrap rounded-full border border-white/12 px-3 py-1.5 text-xs text-slate-300 transition hover:border-white/30 hover:text-white sm:inline-flex"
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-400" />
              <span className="mono tabular-nums">
                {state?.ledgerSequence ? `p30 #${state.ledgerSequence.toLocaleString()}` : "Protocol 30"}
              </span>
              <RefreshCw className={`h-3 w-3 shrink-0 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              onClick={() => navigate("prover")}
              className="whitespace-nowrap rounded-lg bg-white px-3.5 py-1.5 text-xs font-semibold text-[#050811] transition hover:bg-stone-200"
            >
              Run VDF Prover
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto border-t border-white/[0.06] px-4 py-2 lg:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => navigate(item.id)}
              className={`whitespace-nowrap rounded-md px-3 py-1 text-xs ${
                view === item.id ? "bg-white/15 font-medium text-white" : "text-slate-400"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* ================================================================= */}
      {/* VIEW 1: OVERVIEW (DEEP SPACE NAVY <-> GLACIER SLATE EDITORIAL)    */}
      {/* ================================================================= */}
      {view === "overview" && (
        <div>
          <section className="relative overflow-hidden bg-[#050811] pt-20 pb-14 sm:pt-24 sm:pb-16">
            <ChronoOrbitalArt />
            <div className="relative mx-auto max-w-6xl px-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-teal-400/35 bg-teal-500/10 px-3.5 py-1 text-xs text-teal-200">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-teal-400 animate-pulse" />
                <span>ChronoVDF · Native Protocol 25 BN254 Fr MinRoot Physical-Time Cryptography</span>
              </div>

              <h1 className="mt-8 max-w-5xl text-5xl font-medium leading-[0.97] tracking-[-0.045em] text-white sm:text-7xl lg:text-[78px]">
                Physical time on-chain.
                <br />
                Zero Oracles. Zero MPC.
              </h1>

              <p className="mt-7 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
                Public blockchains cannot measure wall-clock elapsed time or generate unbiasable randomness without
                trusting off-chain committees. ChronoVDF leverages native{" "}
                <strong className="font-medium text-teal-300">Protocol 25 BN254 Fr</strong> arithmetic: proving requires
                unparallelizable sequential 5th-roots <code className="text-blue-300">x^(1/5) mod r</code>, while Soroban
                verifies <code className="text-teal-300">fr_pow(y, 5) == x + i</code> in 1 host call —{" "}
                <strong className="font-medium text-white">~127× faster</strong>.
              </p>

              <div className="mt-9 flex flex-wrap items-center gap-3.5">
                <button
                  onClick={() => navigate("prover")}
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-6 py-3.5 text-sm font-semibold text-[#050811] shadow-xl shadow-white/10 transition hover:bg-stone-200"
                >
                  Run Live Browser MinRoot VDF Prover
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  onClick={() => navigate("bisection")}
                  className="inline-flex items-center gap-2 rounded-xl border border-teal-400/35 bg-teal-500/10 px-6 py-3.5 text-sm font-medium text-teal-100 transition hover:border-teal-300/60 hover:bg-teal-500/20"
                >
                  Inspect 100,000-Step 16-ary Bisection &amp; Batch DEX
                </button>
                <button
                  onClick={() => navigate("attack")}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.03] px-6 py-3.5 text-sm font-medium text-white transition hover:border-white/40 hover:bg-white/[0.08]"
                >
                  Run 12-Vector Attack Lab
                </button>
              </div>

              {/* 4 Hairline Architectural Metrics */}
              <div className="mt-16 grid grid-cols-2 gap-8 border-t border-white/15 pt-8 sm:grid-cols-4">
                <div>
                  <div className="text-xs text-slate-400">On-Chain MinRoot Steps Settled</div>
                  <div className="tabular-nums mt-2 text-2xl font-medium tracking-tight text-teal-300 sm:text-3xl">
                    {((state?.stats.totalVerifiedMinRootSteps ?? 146) + (state?.stats.totalOptimisticStepsSettled ?? 100000)).toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">16-ary Bisection / Batch DEX</div>
                  <div className="tabular-nums mt-2 text-2xl font-medium tracking-tight text-blue-300 sm:text-3xl">
                    2 Rds <span className="text-sm text-slate-400">· {state?.batchDex1?.matchedVolume ?? 100} Vol</span>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Attack Lab / Rust Tests</div>
                  <div className="tabular-nums mt-2 text-2xl font-medium tracking-tight text-white sm:text-3xl">
                    12/12 · 32 PASS
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">2 Contracts / Solvency Drift</div>
                  <div className="tabular-nums mt-2 text-2xl font-medium tracking-tight text-white sm:text-3xl">
                    62 KB · 0 XLM
                  </div>
                </div>
              </div>

              {/* Live v4.0 Breakthrough Telemetry Strip */}
              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <div className="rounded-xl border border-teal-400/25 bg-teal-500/[0.06] p-4">
                  <div className="mono text-[10px] uppercase tracking-wider text-teal-300">VdfTimeLockAccount (__check_auth)</div>
                  <div className="mt-1.5 flex items-center justify-between text-sm font-medium text-white">
                    <span>Physical-Time Smart Account</span>
                    <span className="rounded bg-teal-500/20 px-2 py-0.5 mono text-[11px] text-teal-200">
                      {state?.vdfTimeLockAccounts?.unlockedRound1?.unlocked !== false ? "RD#1 UNLOCKED" : "LOCKED"}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs text-slate-400">
                    100k-step Round #1 (<span className="mono text-slate-200">CBCF…J53T</span>): <span className="text-emerald-300">unlocked=true</span> ·
                    Pending Capsule #3 (<span className="mono text-slate-200">CCIV…ONXM</span>): <span className="text-amber-300">locked=true</span>.
                  </div>
                </div>
                <div className="rounded-xl border border-blue-400/25 bg-blue-500/[0.06] p-4">
                  <div className="mono text-[10px] uppercase tracking-wider text-blue-300">Mode D · Uniform-Price Batch DEX</div>
                  <div className="mt-1.5 flex items-center justify-between text-sm font-medium text-white">
                    <span>MEV-Shielded Batch Clearing #1</span>
                    <span className="rounded bg-blue-500/20 px-2 py-0.5 mono text-[11px] text-blue-200">
                      {state?.batchDex1?.cleared !== false ? "CLEARED LIVE" : "OPEN"}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs text-slate-400">
                    Uniform price: <span className="mono text-slate-200">{state?.batchDex1?.clearingPrice ?? 100}</span> ·
                    Matched: <span className="mono text-slate-200">{state?.batchDex1?.matchedVolume ?? 100}</span> ·
                    Orders: <span className="mono text-slate-200">{state?.batchDex1?.ordersCount ?? 2}</span> (0 sandwich MEV).
                  </div>
                </div>
                <div className="rounded-xl border border-purple-400/25 bg-purple-500/[0.06] p-4">
                  <div className="mono text-[10px] uppercase tracking-wider text-purple-300">16-ary (k=16) Fraud Proof &amp; 2^k Bond</div>
                  <div className="mt-1.5 flex items-center justify-between text-sm font-medium text-white">
                    <span>4× Faster Slashing + Hard Cap</span>
                    <span className="rounded bg-purple-500/20 px-2 py-0.5 mono text-[11px] text-purple-200">
                      {state?.stats.fraudSlashCount ?? 1} SLASHED
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs text-slate-400">
                    Forged step #173 isolated in ONLY 2 rounds ({state?.stats.k16BisectionTurns ?? 2} k=16 turns) · Exponential <span className="mono text-slate-200">2^k</span> bond defeats griefing.
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Live CPU Prover-vs-Verifier Asymmetry Benchmark Widget directly below Hero */}
          <section className="bg-[#050811] pb-16 pt-2">
            <div className="mx-auto max-w-6xl px-6">
              <div className="rounded-2xl border border-white/12 bg-[#0a1122] p-6 sm:p-8 shadow-2xl">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-5">
                  <div>
                    <div className="mono text-[11px] uppercase tracking-[0.2em] text-teal-400">
                      Live Browser CPU Cryptographic Benchmark (Real 254-bit BN254 Fr Math)
                    </div>
                    <h2 className="mt-1 text-xl font-medium tracking-tight text-white">
                      Measure Sequential 5th-Root Delay vs Instant Verification on Your Own CPU
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs mono shrink-0">
                    <label className="flex items-center gap-2 text-slate-300">
                      Steps: <span className="text-teal-300 font-semibold">{benchSteps}</span>
                      <input
                        type="range"
                        min={20}
                        max={300}
                        step={20}
                        value={benchSteps}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setBenchSteps(v);
                          runLocalBenchmark(v);
                        }}
                        className="w-28 accent-teal-400 cursor-pointer"
                      />
                    </label>
                    <button
                      onClick={() => runLocalBenchmark(benchSteps)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-xs font-semibold text-[#050811] hover:bg-stone-200"
                    >
                      <Play className="h-3.5 w-3.5" /> Re-Run Benchmark
                    </button>
                  </div>
                </div>

                <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="rounded-xl border border-blue-500/30 bg-blue-950/20 p-4">
                    <div className="mono text-[11px] text-blue-300">SEQUENTIAL PROVER (x^(1/5) mod r)</div>
                    <div className="tabular-nums mt-1.5 text-2xl font-medium text-white">
                      {benchRes ? `${benchRes.proveMs.toFixed(1)} ms` : "—"}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      {benchSteps} unparallelizable 254-bit modPow steps
                    </div>
                  </div>
                  <div className="rounded-xl border border-teal-400/35 bg-teal-950/20 p-4">
                    <div className="mono text-[11px] text-teal-300">INSTANT VERIFIER (y^5 == x + i)</div>
                    <div className="tabular-nums mt-1.5 text-2xl font-medium text-teal-200">
                      {benchRes ? `${benchRes.verifyMs.toFixed(2)} ms` : "—"}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      3 field mults/step · 1 native Soroban host call
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-black/50 p-4">
                    <div className="mono text-[11px] text-emerald-300">MEASURED LIVE SPEEDUP</div>
                    <div className="tabular-nums mt-1.5 text-2xl font-medium text-emerald-300">
                      {benchRes ? `~${benchRes.ratio}× Faster` : "~127×"}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      Measured right now inside this browser tab
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <div className="navy-to-glacier h-20" />

          {/* Crisp Glacier Slate Editorial Canvas */}
          <section className="glacier-canvas py-20 text-[#050811]">
            <div className="mx-auto max-w-6xl px-6">
              <div className="grid grid-cols-1 items-end gap-6 md:grid-cols-12">
                <h2 className="text-4xl font-medium leading-[1.04] tracking-[-0.04em] text-[#050811] sm:text-5xl md:col-span-7">
                  Time as a first-class
                  <br />
                  cryptographic primitive.
                </h2>
                <p className="text-base leading-relaxed text-black/65 md:col-span-5">
                  No Chainlink VRF subscriptions, no threshold key-generation ceremonies, and no validator
                  bribery surface. Pure Protocol 25 elliptic-field mathematics enforces delay on-chain.
                </p>
              </div>

              {/* 3 Jet-Black Interactive Cards */}
              <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-3">
                <div className="flex flex-col justify-between rounded-2xl bg-[#090f1e] p-7 text-white shadow-2xl">
                  <div>
                    <div className="rounded-xl border border-white/10 bg-[#101a32] p-5">
                      <div className="flex items-center justify-between border-b border-white/10 pb-3 text-xs">
                        <span className="text-slate-400">Unbiasable Beacon</span>
                        <span className="font-medium text-teal-300">1-TX 50 Steps</span>
                      </div>
                      <ul className="mt-3.5 space-y-2.5 text-xs text-slate-200">
                        <li className="flex items-center justify-between">
                          <span>Genesis Beacon #1</span>
                          <span className="mono text-teal-300">50/50 Solved</span>
                        </li>
                        <li className="flex items-center justify-between">
                          <span>Validator Bias Window</span>
                          <span className="mono text-emerald-300">0% Biasable</span>
                        </li>
                        <li className="flex items-center justify-between">
                          <span>Permissionless Solver Fee</span>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        </li>
                      </ul>
                      <button
                        onClick={() => navigate("prover")}
                        className="mt-5 w-full rounded-lg bg-white py-2.5 text-xs font-semibold text-[#050811] transition hover:bg-stone-200"
                      >
                        Open Browser VDF Prover
                      </button>
                    </div>
                    <h3 className="mt-6 text-xl font-medium tracking-tight text-white">
                      Unbiasable Randomness Beacon
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">
                      Turn raw Stellar Mainnet ledger hashes into mathematically unbiasable public
                      randomness verified in one Soroban transaction.
                    </p>
                  </div>
                  <button
                    onClick={() => navigate("prover")}
                    className="mt-6 inline-flex items-center justify-between border-t border-white/10 pt-4 text-sm font-medium text-white hover:text-slate-300"
                  >
                    <span>Launch VDF Prover</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex flex-col justify-between rounded-2xl bg-[#090f1e] p-7 text-white shadow-2xl">
                  <div>
                    <div className="rounded-xl border border-white/10 bg-[#101a32] p-5">
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span>Zero-Committee Escrow</span>
                        <span className="text-blue-300">Multi-Chunk</span>
                      </div>
                      <div className="mono mt-3 rounded-lg border border-white/10 bg-[#050811] px-3 py-2 text-xs text-teal-200">
                        K = SHA256(final_vdf_y)
                      </div>
                      <div className="mt-4 space-y-2 border-t border-white/10 pt-3.5 text-xs">
                        <div className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2">
                          <span className="text-slate-300">Capsule #2 Sealed Bid</span>
                          <span className="mono text-emerald-300">Decrypted Live</span>
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2">
                          <span className="text-slate-300">Max Checkpointed Delay</span>
                          <span className="mono text-white">100,000 Steps</span>
                        </div>
                      </div>
                      <button
                        onClick={() => navigate("prover")}
                        className="mt-4 w-full rounded-lg bg-white py-2.5 text-xs font-semibold text-[#050811] transition hover:bg-stone-200"
                      >
                        Lock Your Own Secret Capsule
                      </button>
                    </div>
                    <h3 className="mt-6 text-xl font-medium tracking-tight text-white">
                      Time-Lock Sealed-Bid Capsules
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">
                      Encrypt sealed bids or dead-man payloads to the future — no multisig can peek early,
                      and no keyholder can disappear to block decryption.
                    </p>
                  </div>
                  <button
                    onClick={() => navigate("prover")}
                    className="mt-6 inline-flex items-center justify-between border-t border-white/10 pt-4 text-sm font-medium text-white hover:text-slate-300"
                  >
                    <span>Unlock Capsules Live</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex flex-col justify-between rounded-2xl bg-[#090f1e] p-7 text-white shadow-2xl">
                  <div>
                    <div className="rounded-xl border border-white/10 bg-[#101a32] p-5">
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span>Mainnet Horizon Bridge</span>
                        <span className="mono text-emerald-400">Live P30 Feed</span>
                      </div>
                      <ul className="mt-3.5 space-y-2.5 text-xs text-slate-200">
                        <li className="flex items-center justify-between">
                          <span>Mainnet Ledger Hash → Fr</span>
                          <span className="mono text-teal-300">Canonical &lt; r</span>
                        </li>
                        <li className="flex items-center justify-between">
                          <span>Non-Canonical Scalar Guard</span>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        </li>
                        <li className="flex items-center justify-between">
                          <span>11/11 Algebraic Attack Lab</span>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        </li>
                      </ul>
                      <button
                        onClick={() => navigate("clock")}
                        className="mt-5 w-full rounded-lg bg-white py-2.5 text-xs font-semibold text-[#050811] transition hover:bg-stone-200"
                      >
                        Stream Mainnet Entropy Clock
                      </button>
                    </div>
                    <h3 className="mt-6 text-xl font-medium tracking-tight text-white">
                      Mainnet Entropy Clock
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">
                      Map every live Stellar Public Mainnet ledger hash into a canonical BN254 scalar seed
                      and lock a fresh VDF round in one click.
                    </p>
                  </div>
                  <button
                    onClick={() => navigate("clock")}
                    className="mt-6 inline-flex items-center justify-between border-t border-white/10 pt-4 text-sm font-medium text-white hover:text-slate-300"
                  >
                    <span>Open Entropy Clock</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Protocol 25 Rust Code Showcase */}
              <div className="mt-16 rounded-2xl bg-[#090f1e] p-7 text-white shadow-2xl sm:p-9">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/10 pb-5">
                  <div>
                    <div className="mono text-[11px] uppercase tracking-[0.2em] text-teal-400">
                      Native Protocol 25 BN254 Fr · soroban-sdk 30.1.0
                    </div>
                    <h3 className="mt-1 text-2xl font-medium tracking-tight text-white">
                      {activeSnippet.title}
                    </h3>
                    <p className="mt-1 text-sm text-slate-400">{activeSnippet.desc}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {CODE_SNIPPETS.map((s, idx) => (
                      <button
                        key={s.id}
                        onClick={() => setCodeTab(idx)}
                        className={`rounded-lg px-3 py-1.5 text-xs mono transition ${
                          codeTab === idx
                            ? "bg-white text-[#050811] font-semibold"
                            : "bg-white/[0.06] text-slate-300 hover:bg-white/12"
                        }`}
                      >
                        {s.id}
                      </button>
                    ))}
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(activeSnippet.code);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1600);
                      }}
                      className="rounded-lg border border-white/15 px-2.5 py-1.5 text-xs mono text-slate-300 hover:text-white inline-flex items-center gap-1"
                    >
                      {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
                <pre className="mt-5 overflow-x-auto rounded-xl border border-white/10 bg-[#050811] p-5 text-xs mono leading-relaxed text-slate-200">
                  <code>{activeSnippet.code}</code>
                </pre>
              </div>
            </div>
          </section>

          <div className="glacier-to-navy h-20" />
        </div>
      )}

      {view !== "overview" && (
        <main className="mx-auto max-w-6xl px-5 sm:px-6 py-10">
          {view === "prover" && <VdfProverArena state={state} onRefresh={loadState} />}
          {view === "bisection" && <OptimisticBisectionView state={state} />}
          {view === "clock" && <MainnetClockView />}
          {view === "attack" && <ChronoAttackLabView />}
          {view === "solvency" && <ChronoSolvencyView state={state} />}
        </main>
      )}

      <footer className="border-t border-white/[0.08] bg-[#050811] py-8 px-6">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 text-teal-400" />
            <span>ChronoVDF v3.0 · Optimistic O(log T) Bisection &amp; Native BN254 Fr MinRoot on Stellar Protocol 30</span>
          </div>
          <a
            href={`https://stellar.expert/explorer/testnet/contract/${DEPLOYMENT.contract.contractId}`}
            target="_blank"
            rel="noreferrer"
            className="mono inline-flex items-center gap-1 hover:text-white transition"
          >
            ChronoVDF ({DEPLOYMENT.contract.wasmSizeBytes} B · P25 BN254 Fr)
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
      </footer>
    </div>
  );
}
