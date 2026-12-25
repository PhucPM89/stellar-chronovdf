import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const RPC_URL = "https://soroban-testnet.stellar.org";
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const STELLAR_BIN = "C:\\Users\\minhp\\tools\\stellar-cli\\stellar.exe";
const server = new rpc.Server(RPC_URL);

// BN254 scalar field order r and unique 5th-root exponent d = 5^{-1} mod (r - 1)
const BN254_R = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;
const BN254_D = 0x26b6a528b427b35493736af8679aad17535cb9d394945a0dcfe7f7a98ccccccdn;

function modPow(base, exp, mod) {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

function bigIntToBe32(n) {
  return Buffer.from(n.toString(16).padStart(64, "0"), "hex");
}

function be32ToBigInt(buf) {
  return BigInt("0x" + Buffer.from(buf).toString("hex"));
}

function computeMinRootChain(startBuf, startStep, steps, storeAll = true) {
  const t0 = performance.now();
  let cur = be32ToBigInt(startBuf);
  const out = storeAll ? [] : null;
  for (let k = 1; k <= steps; k++) {
    const base = (cur + BigInt(startStep + k)) % BN254_R;
    cur = modPow(base, BN254_D, BN254_R);
    if (storeAll) out.push(bigIntToBe32(cur));
  }
  const ms = performance.now() - t0;
  const finalBuf = storeAll ? out[out.length - 1] : bigIntToBe32(cur);
  return { steps: out, finalBuf, ms };
}

function xorStream(plaintextBuf, key32) {
  const out = Buffer.alloc(plaintextBuf.length);
  for (let i = 0; i < plaintextBuf.length; i++) {
    out[i] = plaintextBuf[i] ^ key32[i % key32.length];
  }
  return out;
}

async function friendbot(pubKey) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${pubKey}`);
  if (!res.ok) {
    const txt = await res.text();
    if (!txt.includes("createAccountAlreadyExist") && !txt.includes("already funded")) {
      throw new Error(`Friendbot failed for ${pubKey}: ${txt.slice(0, 140)}`);
    }
  }
}

function deployWasmViaCli(wasmRelPath, secretKey, label, saltHex) {
  const wasmPath = path.join(ROOT, wasmRelPath);
  const args = [
    "contract",
    "deploy",
    "--wasm",
    wasmPath,
    "--source-account",
    secretKey,
    "--network",
    "testnet",
  ];
  if (saltHex) args.push("--salt", saltHex);
  const out = execFileSync(STELLAR_BIN, args, { encoding: "utf8" }).trim();
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const cid = lines[lines.length - 1];
  console.log(`✅ Deployed ${label}: ${cid}`);
  return cid;
}

async function simRead(contractId, method, args, sourcePub) {
  const acc = await server.getAccount(sourcePub);
  const tx = new TransactionBuilder(acc, { fee: "100000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const res = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(res) || !res.result) {
    throw new Error(`simRead(${method}) failed: ${res.error}`);
  }
  return scValToNative(res.result.retval);
}

async function invoke(contractId, method, args, signer, desc) {
  const acc = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(acc, { fee: "1500000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sendRes = await server.sendTransaction(prepared);
  if (sendRes.status === "ERROR") {
    throw new Error(`[${desc}] sendTransaction ERROR: ${JSON.stringify(sendRes.errorResult)}`);
  }
  let getRes = await server.getTransaction(sendRes.hash);
  for (let i = 0; i < 35 && getRes.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    getRes = await server.getTransaction(sendRes.hash);
  }
  if (getRes.status !== "SUCCESS") {
    throw new Error(`[${desc}] TX ${sendRes.hash} status=${getRes.status}`);
  }
  const retval = getRes.returnValue ? scValToNative(getRes.returnValue) : null;
  const record = {
    description: desc,
    method,
    hash: sendRes.hash,
    ledger: getRes.ledger,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sendRes.hash}`,
  };
  console.log(`✅ [${desc}] ledger=#${getRes.ledger} tx=${sendRes.hash.slice(0, 12)}...`);
  return { record, retval };
}

async function waitForLedger(targetLedger) {
  for (let i = 0; i < 40; i++) {
    const latest = await server.getLatestLedger();
    if (latest.sequence >= targetLedger) return latest.sequence;
    await new Promise((r) => setTimeout(r, 2500));
  }
  throw new Error(`Timed out waiting for ledger ${targetLedger}`);
}

const u32 = (n) => nativeToScVal(Number(n), { type: "u32" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
const boolSc = (b) => nativeToScVal(Boolean(b), { type: "bool" });
const str = (s) => nativeToScVal(s, { type: "string" });
const addr = (a) => Address.fromString(a).toScVal();
const bytes = (buf) => nativeToScVal(Buffer.from(buf), { type: "bytes" });
const vecSc = (items) => xdr.ScVal.scvVec(items);

async function main() {
  const secretsPath = path.join(ROOT, ".secrets.local.json");
  let s = fs.existsSync(secretsPath) ? JSON.parse(fs.readFileSync(secretsPath, "utf8")) : {};
  const funder = s.funderSecret ? Keypair.fromSecret(s.funderSecret) : Keypair.random();
  const beneficiary = s.beneficiarySecret ? Keypair.fromSecret(s.beneficiarySecret) : Keypair.random();
  const solver = s.solverSecret ? Keypair.fromSecret(s.solverSecret) : Keypair.random();
  const watchtower = s.watchtowerSecret ? Keypair.fromSecret(s.watchtowerSecret) : Keypair.random();

  fs.writeFileSync(
    secretsPath,
    JSON.stringify(
      {
        funderSecret: funder.secret(),
        beneficiarySecret: beneficiary.secret(),
        solverSecret: solver.secret(),
        watchtowerSecret: watchtower.secret(),
      },
      null,
      2
    )
  );

  console.log("🔑 Funding Testnet Funder, Beneficiary, Solver & Bisection Watchtower via Friendbot...");
  await Promise.all([
    friendbot(funder.publicKey()),
    friendbot(beneficiary.publicKey()),
    friendbot(solver.publicKey()),
    friendbot(watchtower.publicKey()),
  ]);

  const saltHex = "56" + Date.now().toString(16).padStart(62, "0");
  const wasmRel = "target/wasm32v1-none/release/chrono_vdf.wasm";
  const vdfId = deployWasmViaCli(wasmRel, funder.secret(), "ChronoVDF v2.0 (Optimistic O(log T) Bisection + MinRoot)", saltHex);
  const wasmSize = fs.statSync(path.join(ROOT, wasmRel)).size;
  const txs = [];

  // =========================================================================
  // MODE A: Direct On-Chain MinRoot Verification (Beacon #1, Capsule #2, Judge Capsule #3)
  // =========================================================================
  const seed1 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:Protocol30:Beacon:Genesis:v2:1"))], funder.publicKey());
  const c1 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(1),
      str("Beacon #1 · Genesis Unbiasable VDF Round (50 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed1),
      u32(50),
      bytes(Buffer.alloc(0)),
      i128(20_000_000),
      i128(0),
    ],
    funder,
    "Mode A · Open Beacon Round #1 (50 BN254 Fr MinRoot Steps · 2 XLM Bounty)"
  );
  txs.push(c1.record);

  const proof1 = computeMinRootChain(seed1, 0, 50, true);
  const v1 = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(1), addr(solver.publicKey()), vecSc(proof1.steps.map(bytes))],
    solver,
    "Mode A · Verify 50 MinRoot Steps in 1 TX -> Beacon #1 Finalized (+2 XLM)"
  );
  txs.push(v1.record);

  const seed2 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:TimeCapsule:SealedBid:v2:2"))], funder.publicKey());
  const proof2 = computeMinRootChain(seed2, 0, 60, true);
  const secretPlaintext = "SEALED_BID: 420,000 XLM @ 0.258 USDC — UNLOCKED BY PHYSICAL TIME ONLY";
  const cipher2 = xorStream(Buffer.from(secretPlaintext, "utf8"), crypto.createHash("sha256").update(proof2.finalBuf).digest());

  const c2 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(2),
      str("Capsule #2 · Zero-Committee Sealed Bid (60 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed2),
      u32(60),
      bytes(cipher2),
      i128(10_000_000),
      i128(50_000_000),
    ],
    funder,
    "Mode A · Lock Time-Capsule #2 (60 MinRoot Steps · 5 XLM Escrow)"
  );
  txs.push(c2.record);

  const v2a = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(2), addr(solver.publicKey()), vecSc(proof2.steps.slice(0, 30).map(bytes))],
    solver,
    "Mode A · Verify Chunk 1/2 (steps 1..30) on Capsule #2"
  );
  txs.push(v2a.record);

  const v2b = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(2), addr(solver.publicKey()), vecSc(proof2.steps.slice(30, 60).map(bytes))],
    solver,
    "Mode A · Verify Chunk 2/2 (steps 31..60) -> Capsule #2 Decrypted (+5 XLM)"
  );
  txs.push(v2b.record);

  const seed3 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:JudgeLiveVDF:Capsule:v2:3"))], funder.publicKey());
  const proof3 = computeMinRootChain(seed3, 0, 40, true);
  const judgePlaintext = "CHRONOVDF v2.0 VERIFIED: ZERO ORACLES · O(log T) BISECTION ON STELLAR P30";
  const cipher3 = xorStream(Buffer.from(judgePlaintext, "utf8"), crypto.createHash("sha256").update(proof3.finalBuf).digest());

  const c3 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(2),
      str("Capsule #3 · Live Judge Browser VDF Prover (40 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed3),
      u32(40),
      bytes(cipher3),
      i128(10_000_000),
      i128(20_000_000),
    ],
    funder,
    "Mode A · Open Live Judge Capsule #3 (40 MinRoot Steps · Interactive)"
  );
  txs.push(c3.record);

  // =========================================================================
  // MODE B-1 (v3.0): Optimistic O(1) Gas VDF — 100,000 REAL Sequential BN254 Fr Steps!
  // =========================================================================
  const OPT1_STEPS = 100_000;
  const optSeed1 = await simRead(
    vdfId,
    "derive_seed_fr",
    [bytes(Buffer.from("Stellar:ChronoVDF:v3:Optimistic100k:1"))],
    funder.publicKey()
  );
  console.log(`⏳ Computing ${OPT1_STEPS.toLocaleString()} REAL sequential BN254 Fr 5th-roots off-chain...`);
  const optProof1 = computeMinRootChain(optSeed1, 0, OPT1_STEPS, false);
  console.log(`⏱️  Computed ${OPT1_STEPS.toLocaleString()} sequential steps in ${(optProof1.ms / 1000).toFixed(2)}s!`);

  const o1Open = await invoke(
    vdfId,
    "open_optimistic_vdf",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      str("Optimistic #1 · 100,000-Step Real MinRoot VDF (O(1) Gas)"),
      bytes(optSeed1),
      u32(OPT1_STEPS),
      u32(2), // 2-ledger dispute window (~10s on Testnet)
      i128(30_000_000), // 3 XLM bounty
      i128(50_000_000), // 5 XLM bond
    ],
    funder,
    `Mode B · Open Optimistic VDF #1 (${OPT1_STEPS.toLocaleString()} Steps · 3 XLM Bounty · 5 XLM Bond)`
  );
  txs.push(o1Open.record);

  const o1Claim = await invoke(
    vdfId,
    "submit_optimistic_claim",
    [addr(solver.publicKey()), u64(1), bytes(optProof1.finalBuf)],
    solver,
    `Mode B · Submit O(1) Optimistic Claim for ${OPT1_STEPS.toLocaleString()} Real MinRoot Steps`
  );
  txs.push(o1Claim.record);

  const targetFinalizeLedger = o1Claim.record.ledger + 3;
  console.log(`⏳ Waiting for ledger #${targetFinalizeLedger} so Optimistic #1 dispute window closes...`);
  await waitForLedger(targetFinalizeLedger);

  const o1Fin = await invoke(
    vdfId,
    "finalize_optimistic_vdf",
    [u64(1)],
    solver,
    `Mode B · Finalize ${OPT1_STEPS.toLocaleString()}-Step Optimistic VDF #1 in 1 O(1) TX (Unchallenged!)`
  );
  txs.push(o1Fin.record);

  // =========================================================================
  // MODE B-2 (v3.0): LIVE 16-ARY (k=16) Interactive Bisection Fraud-Proof Slash!
  // 256-step VDF where cheater forges step #173 -> caught in ONLY 2 ROUNDS (vs 8 binary = 4x faster!)
  // =========================================================================
  const OPT2_STEPS = 256;
  const FORGE_STEP = 173;
  const optSeed2 = await simRead(
    vdfId,
    "derive_seed_fr",
    [bytes(Buffer.from("Stellar:ChronoVDF:v3:K16BisectionSlash:2"))],
    funder.publicKey()
  );
  const honest2 = computeMinRootChain(optSeed2, 0, OPT2_STEPS, true);
  const forged2 = [optSeed2, ...honest2.steps.slice(0, FORGE_STEP - 1)];
  let curF = (be32ToBigInt(honest2.steps[FORGE_STEP - 1]) + 0x1337n) % BN254_R;
  forged2.push(bigIntToBe32(curF));
  for (let k = FORGE_STEP + 1; k <= OPT2_STEPS; k++) {
    curF = modPow((curF + BigInt(k)) % BN254_R, BN254_D, BN254_R);
    forged2.push(bigIntToBe32(curF));
  }
  const honestTrace2 = [optSeed2, ...honest2.steps];

  const o2Open = await invoke(
    vdfId,
    "open_optimistic_vdf",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      str("Optimistic #2 · v3.0 16-ary Bisection Slash (256 Steps)"),
      bytes(optSeed2),
      u32(OPT2_STEPS),
      u32(120),
      i128(20_000_000),
      i128(40_000_000),
    ],
    funder,
    "v3.0 · Open Optimistic VDF #2 (256 Steps · 16-ary k=16 Fraud-Proof Demo)"
  );
  txs.push(o2Open.record);

  const o2Claim = await invoke(
    vdfId,
    "submit_optimistic_claim",
    [addr(solver.publicKey()), u64(2), bytes(forged2[OPT2_STEPS])],
    solver,
    `v3.0 · Cheating Solver Submits Forged Output (Corrupted at Step #${FORGE_STEP})`
  );
  txs.push(o2Claim.record);

  const o2Disp = await invoke(
    vdfId,
    "open_bisection_dispute",
    [addr(watchtower.publicKey()), u64(2)],
    watchtower,
    "v3.0 · Watchtower Opens 16-ary Bisection Dispute (Posts 4 XLM Counter-Bond)"
  );
  txs.push(o2Disp.record);

  let dState = o2Disp.retval;
  let roundNum = 1;
  while (Number(dState.hi) - Number(dState.lo) > 1) {
    const lo = Number(dState.lo);
    const hi = Number(dState.hi);
    const span = hi - lo;
    const k = Math.min(16, span);
    const cps = [];
    let chosenSlot = k - 1;
    let found = false;
    for (let j = 1; j < k; j++) {
      const idx = lo + Math.floor((span * j) / k);
      cps.push(bytes(forged2[idx]));
      if (!found && Buffer.compare(forged2[idx], honestTrace2[idx]) !== 0) {
        chosenSlot = j - 1;
        found = true;
      }
    }
    const pTx = await invoke(
      vdfId,
      "bisect_propose_k16",
      [addr(solver.publicKey()), u64(2), vecSc(cps)],
      solver,
      `v3.0 · 16-ary Round ${roundNum}: Solver posts ${k - 1} BN254 Fr checkpoints over [${lo}, ${hi}]`
    );
    txs.push(pTx.record);

    const cTx = await invoke(
      vdfId,
      "bisect_pick_k16_slot",
      [addr(watchtower.publicKey()), u64(2), u32(chosenSlot)],
      watchtower,
      `v3.0 · 16-ary Round ${roundNum}: Watchtower isolates slot #${chosenSlot} (16x interval collapse!)`
    );
    txs.push(cTx.record);
    dState = cTx.retval;
    roundNum++;
  }

  const o2Slash = await invoke(
    vdfId,
    "resolve_single_step_proof",
    [u64(2)],
    watchtower,
    `v3.0 · Single-Step BN254 Fr Proof Isolates Forged Step #${FORGE_STEP} in ${roundNum - 1} Rounds -> 100% SLASH (+8 XLM!)`
  );
  txs.push(o2Slash.record);

  // =========================================================================
  // MODE C: Live MEV-Proof Commit-Reveal Fair Auction Powered by ChronoVDF Beacon!
  // =========================================================================
  const seed4 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:FairAuction:Beacon:v2:4"))], funder.publicKey());
  const c4 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(1),
      str("Beacon #4 · MEV-Proof Fair Auction Randomness Seed (20 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed4),
      u32(20),
      bytes(Buffer.alloc(0)),
      i128(10_000_000),
      i128(0),
    ],
    funder,
    "Mode C · Open Beacon #4 (20 Steps) for MEV-Proof Fair Auction #1"
  );
  txs.push(c4.record);

  const a1Create = await invoke(
    vdfId,
    "create_fair_auction",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      str("Fair Auction #1 · Zero-MEV Commit-Reveal (5 XLM Stake)"),
      u64(4), // Challenge #4
      boolSc(false), // Mode A Direct Challenge
      i128(50_000_000), // 5 XLM entry stake per bidder -> 10 XLM total pool
    ],
    funder,
    "Mode C · Create MEV-Proof Fair Auction #1 Bound to Beacon #4 (5 XLM Stake)"
  );
  txs.push(a1Create.record);

  const commitA = crypto.createHash("sha256").update("funder-blind-bid-1").digest();
  const commitB = crypto.createHash("sha256").update("beneficiary-blind-bid-2").digest();
  const a1Bid1 = await invoke(
    vdfId,
    "commit_fair_bid",
    [addr(funder.publicKey()), u64(1), bytes(commitA)],
    funder,
    "Mode C · Bidder #1 Commits Blind Hash Before VDF Solves"
  );
  txs.push(a1Bid1.record);

  const a1Bid2 = await invoke(
    vdfId,
    "commit_fair_bid",
    [addr(beneficiary.publicKey()), u64(1), bytes(commitB)],
    beneficiary,
    "Mode C · Bidder #2 Commits Blind Hash Before VDF Solves"
  );
  txs.push(a1Bid2.record);

  const proof4 = computeMinRootChain(seed4, 0, 20, true);
  const v4 = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(4), addr(solver.publicKey()), vecSc(proof4.steps.map(bytes))],
    solver,
    "Mode C · Solve Beacon #4 (20 MinRoot Steps) -> Unbiasable Auction Seed Ready"
  );
  txs.push(v4.record);

  const a1Settle = await invoke(
    vdfId,
    "settle_fair_auction",
    [u64(1)],
    solver,
    "Mode C · Settle MEV-Proof Fair Auction #1 Deterministically via IChronoBeacon (+10 XLM Winner Paid!)"
  );
  txs.push(a1Settle.record);

  // =========================================================================
  // MODE D (v3.0): LIVE VDF-SHIELDED UNIFORM-PRICE BATCH CLEARING DEX!
  // =========================================================================
  const seed5 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:BatchDex:v3:5"))], funder.publicKey());
  const c5 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(1),
      str("Beacon #5 · v3.0 Uniform-Price Batch DEX Shield (16 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed5),
      u32(16),
      bytes(Buffer.alloc(0)),
      i128(10_000_000),
      i128(0),
    ],
    funder,
    "Mode D · Open Beacon #5 (16 Steps) for VDF-Shielded Batch Clearing DEX #1"
  );
  txs.push(c5.record);

  const dexCreate = await invoke(
    vdfId,
    "create_batch_dex",
    [addr(funder.publicKey()), str("Batch DEX #1 · XLM/USDC MEV-Shielded Clearing"), u64(5), boolSc(false)],
    funder,
    "Mode D · Create VDF-Shielded Uniform-Price Batch Clearing DEX #1"
  );
  txs.push(dexCreate.record);

  const saltB = crypto.createHash("sha256").update("dex-buy-salt-1").digest();
  const saltS1 = crypto.createHash("sha256").update("dex-sell-salt-1").digest();
  const saltS2 = crypto.createHash("sha256").update("dex-sell-salt-2").digest();
  const dc0 = await simRead(vdfId, "preview_dex_commit", [u64(1), addr(funder.publicKey()), boolSc(true), i128(1_200_000), i128(100), bytes(saltB)], funder.publicKey());
  const dc1 = await simRead(vdfId, "preview_dex_commit", [u64(1), addr(beneficiary.publicKey()), boolSc(false), i128(1_050_000), i128(60), bytes(saltS1)], funder.publicKey());
  const dc2 = await simRead(vdfId, "preview_dex_commit", [u64(1), addr(watchtower.publicKey()), boolSc(false), i128(1_120_000), i128(50), bytes(saltS2)], funder.publicKey());

  txs.push((await invoke(vdfId, "commit_dex_order", [addr(funder.publicKey()), u64(1), bytes(dc0)], funder, "Mode D · Commit Sealed Buy Limit Order (Hidden Until VDF Finalizes)")).record);
  txs.push((await invoke(vdfId, "commit_dex_order", [addr(beneficiary.publicKey()), u64(1), bytes(dc1)], beneficiary, "Mode D · Commit Sealed Sell Limit Order #1")).record);
  txs.push((await invoke(vdfId, "commit_dex_order", [addr(watchtower.publicKey()), u64(1), bytes(dc2)], watchtower, "Mode D · Commit Sealed Sell Limit Order #2")).record);

  const proof5 = computeMinRootChain(seed5, 0, 16, true);
  txs.push((await invoke(vdfId, "verify_vdf_chunk", [u64(5), addr(solver.publicKey()), vecSc(proof5.steps.map(bytes))], solver, "Mode D · Solve Beacon #5 -> Unlocks Sealed DEX Orders")).record);

  txs.push((await invoke(vdfId, "reveal_dex_order", [addr(funder.publicKey()), u64(1), u32(0), boolSc(true), i128(1_200_000), i128(100), bytes(saltB)], funder, "Mode D · Reveal Buy 100 @ <= 0.120 USDC")).record);
  txs.push((await invoke(vdfId, "reveal_dex_order", [addr(beneficiary.publicKey()), u64(1), u32(1), boolSc(false), i128(1_050_000), i128(60), bytes(saltS1)], beneficiary, "Mode D · Reveal Sell 60 @ >= 0.105 USDC")).record);
  txs.push((await invoke(vdfId, "reveal_dex_order", [addr(watchtower.publicKey()), u64(1), u32(2), boolSc(false), i128(1_120_000), i128(50), bytes(saltS2)], watchtower, "Mode D · Reveal Sell 50 @ >= 0.112 USDC")).record);

  const dexClear = await invoke(
    vdfId,
    "clear_batch_dex",
    [u64(1)],
    solver,
    "Mode D · LIVE Uniform-Price Batch Clearing Executed (100 Matched Vol, 0 MEV Sandwich!)"
  );
  txs.push(dexClear.record);

  // Final Solvency & Global Stats Snapshot
  const sol = await simRead(vdfId, "audit_solvency", [addr(XLM_SAC)], funder.publicKey());
  const st = await simRead(vdfId, "get_stats", [], funder.publicKey());

  const dep = {
    version: "3.0.0",
    deployedAt: new Date().toISOString(),
    network: "Stellar Protocol 30 Testnet",
    rpcUrl: RPC_URL,
    mainnetHorizonUrl: "https://horizon.stellar.org",
    xlmSacAddress: XLM_SAC,
    funderAddress: funder.publicKey(),
    beneficiaryAddress: beneficiary.publicKey(),
    solverAddress: solver.publicKey(),
    watchtowerAddress: watchtower.publicKey(),
    contract: {
      contractId: vdfId,
      wasmSizeBytes: wasmSize,
      explorerUrl: `https://stellar.expert/explorer/testnet/contract/${vdfId}`,
    },
    optimisticSummary: {
      honestRoundSteps: OPT1_STEPS,
      honestComputeMs: Math.round(optProof1.ms),
      bisectionSteps: OPT2_STEPS,
      bisectionForgedStep: FORGE_STEP,
      bisectionRoundsExecuted: roundNum - 1,
    },
    solvencySnapshot: {
      liveBalanceStroops: String(sol.live_balance),
      totalAccountedStroops: String(sol.total_accounted),
      unattributedSurplusStroops: String(sol.unattributed_surplus),
      isSolvent: Boolean(sol.is_solvent),
      ledgerSequence: Number(sol.ledger_sequence),
    },
    statsSnapshot: {
      challengeCount: Number(st.challenge_count),
      solvedCount: Number(st.solved_count),
      totalVerifiedMinRootSteps: Number(st.total_verified_minroot_steps),
      totalBountiesPaidStroops: String(st.total_bounties_paid_stroops),
      totalEscrowUnlockedStroops: String(st.total_escrow_unlocked_stroops),
      optimisticRoundCount: Number(st.optimistic_round_count),
      optimisticFinalizedCount: Number(st.optimistic_finalized_count),
      fraudSlashCount: Number(st.fraud_slash_count),
      fairAuctionCount: Number(st.fair_auction_count),
      batchDexCount: Number(st.batch_dex_count ?? 0),
      k16BisectionTurns: Number(st.k16_bisection_turns ?? 0),
    },
    transactions: txs,
  };

  fs.mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "deployments", "testnet.json"), JSON.stringify(dep, null, 2));
  console.log("\n⏳ CHRONOVDF v3.0 LIVE TESTNET DEPLOYMENT COMPLETE!");
  console.log("   ChronoVDF v2.0:", vdfId, `(${wasmSize} B)`);
  console.log("   Stats         :", dep.statsSnapshot);
  console.log("   Solvency      :", dep.solvencySnapshot);
}

main().catch((e) => {
  console.error("❌ CHRONOVDF v2.0 DEPLOY FAILED:", e);
  process.exit(1);
});
