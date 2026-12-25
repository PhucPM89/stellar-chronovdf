import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
  rpc,
} from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RPC_URL = "https://soroban-testnet.stellar.org";
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const server = new rpc.Server(RPC_URL);

const RSA2048_DEC =
  "2519590847565789349402718324004839857142928212620403202777713783604366202070" +
  "7595556264018525880784406918290641249515082189298559149176184502808489120072" +
  "8449926873928072877767359714183472702618963750149718246911650776133798590957" +
  "0009733045974880842840179742910064245869181719511874612151517265463228221686" +
  "9987549182422433637259085141865462043576798423387184774447920739934236584823" +
  "8242811981638150106748104516603773060562016196762561338441436038339044149526" +
  "3443219011465754445417842402092461651572335077870774981712577246796292638635" +
  "6373289912154831438167899885040445364023527381951378636564391212010397122822" +
  "120720357";
const N = BigInt(RSA2048_DEC);
const modPow = (b, e, m) => { let r = 1n, x = b % m; while (e > 0n) { if (e & 1n) r = (r * x) % m; x = (x * x) % m; e >>= 1n; } return r; };
const isPrime = (n) => {
  const bs = [2n,3n,5n,7n,11n,13n,17n,19n,23n,29n,31n,37n];
  for (const p of bs) { if (n === p) return true; if (n % p === 0n) return false; }
  let d = n - 1n, s = 0n; while ((d & 1n) === 0n) { d >>= 1n; s++; }
  for (const a of bs) {
    let x = modPow(a, d, n); if (x === 1n || x === n - 1n) continue;
    let c = true; for (let i = 1n; i < s; i++) { x = (x * x) % n; if (x === n - 1n) { c = false; break; } }
    if (c) return false;
  }
  return true;
};
const to256 = (v) => Buffer.from(v.toString(16).padStart(512, "0"), "hex");
const deriveBase = (seed) => {
  const out = Buffer.alloc(256);
  for (let c = 0; c < 8; c++) crypto.createHash("sha256").update(Buffer.concat([Buffer.from("CHRONOVDF:RSA2048:BASE:"), Buffer.from([c]), Buffer.from(seed)])).digest().copy(out, c * 32);
  out[0] &= 0x7f; out[255] |= 0x02; return out;
};

function computeWesolowskiProof(seedStr, T) {
  const xBuf = deriveBase(seedStr);
  const x = BigInt("0x" + xBuf.toString("hex"));
  const t0 = Date.now();
  let y = x; for (let i = 0; i < T; i++) y = (y * y) % N;
  const evalMs = Date.now() - t0;
  const yBuf = to256(y);
  const tBuf = Buffer.alloc(8); tBuf.writeBigUInt64BE(BigInt(T));
  const h = crypto.createHash("sha256").update(Buffer.concat([Buffer.from("CHRONOVDF:WESOLOWSKI:RSA2048:V51:"), xBuf, yBuf, tBuf])).digest();
  const raw = BigInt("0x" + h.subarray(0, 16).toString("hex"));
  const base = (raw & ~(1n << 126n)) | (1n << 127n) | 1n;
  let l = 0n, primeNonce = 0;
  for (let n = 0; n <= 1024; n++) {
    const cand = base + BigInt(n) * 2n;
    if (isPrime(cand)) { l = cand; primeNonce = n; break; }
  }
  const t1 = Date.now();
  let pi = 1n, r = 1n;
  for (let i = 0; i < T; i++) {
    const tr = r * 2n; const b = tr >= l ? 1n : 0n; r = b ? tr - l : tr;
    pi = (pi * pi) % N; if (b) pi = (pi * x) % N;
  }
  const proveMs = Date.now() - t1;
  return { xBuf, yBuf, piBuf: to256(pi), primeNonce, evalMs, proveMs };
}

async function retry(fn, label) {
  for (let i = 1; i <= 5; i++) {
    try { return await fn(); } catch (e) {
      if (i === 5) throw e;
      console.warn(`[${label}] retry ${i}/5:`, e?.message || e);
      await new Promise((r) => setTimeout(r, i * 2500));
    }
  }
}

async function fundKp() {
  const kp = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`Friendbot ${r.status}`);
  await new Promise((res) => setTimeout(res, 2000));
  return kp;
}

async function sendTx(kp, op, label) {
  return retry(async () => {
    const acc = await server.getAccount(kp.publicKey());
    const built = new TransactionBuilder(acc, { fee: "5000000", networkPassphrase: Networks.TESTNET })
      .addOperation(op).setTimeout(120).build();
    const sim = await server.simulateTransaction(built);
    if (rpc.Api.isSimulationError(sim)) throw new Error(`${label} sim error: ${sim.error}`);
    const prep = await server.prepareTransaction(built);
    prep.sign(kp);
    const sent = await server.sendTransaction(prep);
    if (sent.status === "ERROR") throw new Error(`${label} send ERROR: ${JSON.stringify(sent.errorResult)}`);
    for (let i = 0; i < 45; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const res = await server.getTransaction(sent.hash);
      if (res.status === "SUCCESS") {
        console.log(`OK [${label}] TX=${sent.hash} ledger=${res.ledger} minResourceFee=${sim.minResourceFee}`);
        return { hash: sent.hash, ledger: res.ledger, minResourceFee: sim.minResourceFee, retval: res.returnValue ? scValToNative(res.returnValue) : null, raw: res };
      }
      if (res.status === "FAILED") throw new Error(`${label} FAILED: ${sent.hash}`);
    }
    throw new Error(`${label} timeout`);
  }, label);
}

async function simRead(kp, cid, method, args = []) {
  const acc = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(acc, { fee: "100000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(cid).call(method, ...args)).setTimeout(30).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error(`${method}: ${"error" in sim ? sim.error : "err"}`);
  return scValToNative(sim.result.retval);
}

async function main() {
  const wasmPath = path.join(ROOT, "target/wasm32v1-none/release/wesolowski_vdf.optimized.wasm");
  const wasm = fs.readFileSync(wasmPath);
  console.log("WASM:", wasm.length, "bytes");

  const [creator, solver, griefer] = await Promise.all([fundKp(), fundKp(), fundKp()]);
  const up = await sendTx(creator, Operation.uploadContractWasm({ wasm }), "upload-wesolowski");
  const wasmHash = crypto.createHash("sha256").update(wasm).digest();
  const dep = await sendTx(
    creator,
    Operation.createCustomContract({ address: Address.fromString(creator.publicKey()), wasmHash, salt: crypto.randomBytes(32), constructorArgs: [] }),
    "deploy-wesolowski"
  );
  const cid = Address.fromScVal(dep.raw.returnValue).toString();
  console.log("WesolowskiVdfContract ID:", cid);

  // 1. Open Wesolowski RSA-2048 Round #1 (T = 200,000 sequential 2048-bit squarings — zero wait, zero bond!)
  const T = 200_000;
  const seedStr = "ChronoVDF:v5:Wesolowski:LiveTestnet:Round1";
  const openTx = await sendTx(
    creator,
    new Contract(cid).call(
      "open_wesolowski_round",
      Address.fromString(creator.publicKey()).toScVal(),
      Address.fromString(XLM_SAC).toScVal(),
      nativeToScVal("RSA-2048 200k-Step Non-Interactive VDF", { type: "string" }),
      xdr.ScVal.scvBytes(Buffer.from(seedStr)),
      nativeToScVal(BigInt(T), { type: "u64" }),
      nativeToScVal(20_000_000n, { type: "i128" })
    ),
    "open-wesolowski-round-1"
  );
  const roundId = Number(openTx.retval);

  // 2. Open Free-Option-Proof Bonded Batch DEX #1 tied to Round #1 (5 XLM reveal bond, 2-ledger reveal window!)
  const dexTx = await sendTx(
    creator,
    new Contract(cid).call(
      "open_bonded_batch_dex",
      Address.fromString(creator.publicKey()).toScVal(),
      Address.fromString(XLM_SAC).toScVal(),
      nativeToScVal("XLM/USDC Free-Option-Proof Bonded DEX", { type: "string" }),
      nativeToScVal(BigInt(roundId), { type: "u64" }),
      nativeToScVal(50_000_000n, { type: "i128" }),
      nativeToScVal(2, { type: "u32" })
    ),
    "open-bonded-dex-1"
  );
  const dexId = Number(dexTx.retval);

  const saltC = crypto.randomBytes(32);
  const saltS = crypto.randomBytes(32);
  const saltG = crypto.randomBytes(32);
  const [cHash, sHash, gHash] = await Promise.all([
    simRead(creator, cid, "preview_bonded_commit", [nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(creator.publicKey()).toScVal(), nativeToScVal(true, { type: "bool" }), nativeToScVal(115n, { type: "i128" }), nativeToScVal(100n, { type: "i128" }), xdr.ScVal.scvBytes(saltC)]),
    simRead(solver, cid, "preview_bonded_commit", [nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(solver.publicKey()).toScVal(), nativeToScVal(false, { type: "bool" }), nativeToScVal(110n, { type: "i128" }), nativeToScVal(100n, { type: "i128" }), xdr.ScVal.scvBytes(saltS)]),
    simRead(griefer, cid, "preview_bonded_commit", [nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(griefer.publicKey()).toScVal(), nativeToScVal(true, { type: "bool" }), nativeToScVal(125n, { type: "i128" }), nativeToScVal(80n, { type: "i128" }), xdr.ScVal.scvBytes(saltG)]),
  ]);

  await sendTx(creator, new Contract(cid).call("commit_bonded_order", nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(creator.publicKey()).toScVal(), xdr.ScVal.scvBytes(Buffer.from(cHash))), "commit-creator");
  await sendTx(solver, new Contract(cid).call("commit_bonded_order", nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(solver.publicKey()).toScVal(), xdr.ScVal.scvBytes(Buffer.from(sHash))), "commit-solver");
  await sendTx(griefer, new Contract(cid).call("commit_bonded_order", nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(griefer.publicKey()).toScVal(), xdr.ScVal.scvBytes(Buffer.from(gHash))), "commit-griefer-non-revealer");

  // 3. Compute REAL 200,000-step Wesolowski RSA-2048 VDF Proof and verify ON-CHAIN IN 1 SINGLE TX!
  console.log(`Computing REAL T=${T} RSA-2048 Wesolowski VDF proof...`);
  const proof = computeWesolowskiProof(seedStr, T);
  console.log(`Computed T=${T} RSA-2048 proof in eval=${proof.evalMs}ms, prove=${proof.proveMs}ms, primeNonce=${proof.primeNonce}`);

  const submitTx = await sendTx(
    solver,
    new Contract(cid).call(
      "submit_wesolowski_proof",
      nativeToScVal(BigInt(roundId), { type: "u64" }),
      Address.fromString(solver.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(proof.yBuf),
      xdr.ScVal.scvBytes(proof.piBuf),
      nativeToScVal(proof.primeNonce, { type: "u32" })
    ),
    "submit-wesolowski-200k-proof"
  );

  // 4. Honest traders reveal; Griefer aborts (free-option attempt) -> SLASHED 100% (5 XLM -> +2.5 XLM each to honest traders!)
  await sendTx(creator, new Contract(cid).call("reveal_bonded_order", nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(creator.publicKey()).toScVal(), nativeToScVal(true, { type: "bool" }), nativeToScVal(115n, { type: "i128" }), nativeToScVal(100n, { type: "i128" }), xdr.ScVal.scvBytes(saltC)), "reveal-creator");
  await sendTx(solver, new Contract(cid).call("reveal_bonded_order", nativeToScVal(BigInt(dexId), { type: "u64" }), Address.fromString(solver.publicKey()).toScVal(), nativeToScVal(false, { type: "bool" }), nativeToScVal(110n, { type: "i128" }), nativeToScVal(100n, { type: "i128" }), xdr.ScVal.scvBytes(saltS)), "reveal-solver");

  // Wait ~12s for 2 ledgers to close past reveal window, then slash non-revealer & clear!
  await new Promise((r) => setTimeout(r, 12000));
  const clearTx = await sendTx(creator, new Contract(cid).call("clear_and_slash_bonded_dex", nativeToScVal(BigInt(dexId), { type: "u64" })), "clear-and-slash-non-revealer");

  const stats = await simRead(creator, cid, "get_stats");
  const sol = await simRead(creator, cid, "audit_solvency", [Address.fromString(XLM_SAC).toScVal()]);
  console.log("LIVE STATS:", stats);
  console.log("SOLVENCY:", sol);
  if (!sol.is_solvent || sol.live_balance !== sol.total_accounted) throw new Error("Solvency drift!");

  const manifest = {
    version: "5.0.0",
    deployedAt: new Date().toISOString(),
    contractId: cid,
    wasmSizeBytes: wasm.length,
    tStepsVerified: T,
    evalMs: proof.evalMs,
    proveMs: proof.proveMs,
    primeNonce: proof.primeNonce,
    beaconHex: Buffer.from(submitTx.retval).toString("hex"),
    txs: {
      deploy: { hash: dep.hash, ledger: dep.ledger },
      openRound1: { hash: openTx.hash, ledger: openTx.ledger },
      submitWesolowski200k: { hash: submitTx.hash, ledger: submitTx.ledger, minResourceFee: submitTx.minResourceFee },
      clearAndSlashNonRevealer: { hash: clearTx.hash, ledger: clearTx.ledger },
    },
    stats: {
      roundCount: Number(stats.round_count),
      solvedCount: Number(stats.solved_count),
      totalRsa2048Squarings: Number(stats.total_rsa2048_squarings),
      totalNonRevealersSlashed: Number(stats.total_non_revealers_slashed),
      totalBondsSlashedStroops: String(stats.total_bonds_slashed_stroops),
    },
    solvency: { live: String(sol.live_balance), accounted: String(sol.total_accounted), isSolvent: Boolean(sol.is_solvent) },
  };
  fs.mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "deployments/v5-wesolowski.json"), JSON.stringify(manifest, null, 2));
  console.log("=== CHRONOVDF v5.0 WESOLOWSKI RSA-2048 LIVE ON TESTNET! ===");
}

main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
