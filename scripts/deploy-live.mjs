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
  const hex = n.toString(16).padStart(64, "0");
  return Buffer.from(hex, "hex");
}

function be32ToBigInt(buf) {
  return BigInt("0x" + Buffer.from(buf).toString("hex"));
}

function computeMinRootChain(startBuf, startStep, steps) {
  const t0 = performance.now();
  let cur = be32ToBigInt(startBuf);
  const out = [];
  for (let k = 1; k <= steps; k++) {
    const base = (cur + BigInt(startStep + k)) % BN254_R;
    cur = modPow(base, BN254_D, BN254_R);
    out.push(bigIntToBe32(cur));
  }
  const ms = performance.now() - t0;
  return { steps: out, finalBuf: out[out.length - 1], ms };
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
  const tx = new TransactionBuilder(acc, { fee: "1000000", networkPassphrase: Networks.TESTNET })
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
  for (let i = 0; i < 30 && getRes.status === "NOT_FOUND"; i++) {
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

const u32 = (n) => nativeToScVal(Number(n), { type: "u32" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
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

  fs.writeFileSync(
    secretsPath,
    JSON.stringify(
      {
        funderSecret: funder.secret(),
        beneficiarySecret: beneficiary.secret(),
        solverSecret: solver.secret(),
      },
      null,
      2
    )
  );

  console.log("🔑 Funding Testnet Funder, Beneficiary & VDF Solver via Friendbot...");
  await Promise.all([
    friendbot(funder.publicKey()),
    friendbot(beneficiary.publicKey()),
    friendbot(solver.publicKey()),
  ]);

  const saltHex = "55" + Date.now().toString(16).padStart(62, "0");
  const wasmRel = "target/wasm32v1-none/release/chrono_vdf.wasm";
  const vdfId = deployWasmViaCli(wasmRel, funder.secret(), "ChronoVDF (BN254 Fr MinRoot)", saltHex);
  const wasmSize = fs.statSync(path.join(ROOT, wasmRel)).size;
  const txs = [];

  // 1. Challenge #1: Unbiasable VDF Randomness Beacon (50 sequential MinRoot steps, verified in 1 TX on Protocol 30!)
  const seed1 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:Protocol30:Beacon:Genesis:1"))], funder.publicKey());
  const c1 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(1), // RandomnessBeacon
      str("Beacon #1 · Genesis Unbiasable VDF Round (50 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed1),
      u32(50),
      bytes(Buffer.alloc(0)),
      i128(20_000_000), // 2 XLM solver bounty
      i128(0),
    ],
    funder,
    "Open Beacon Round #1 (50 BN254 Fr MinRoot Steps · 2 XLM Bounty)"
  );
  txs.push(c1.record);

  const proof1 = computeMinRootChain(seed1, 0, 50);
  console.log(`⏱️  Computed 50 sequential 5th roots mod r in ${proof1.ms.toFixed(1)}ms`);
  const v1 = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(1), addr(solver.publicKey()), vecSc(proof1.steps.map(bytes))],
    solver,
    "Verify 50 MinRoot BN254 Fr steps on-chain in 1 TX -> Beacon #1 Randomness Finalized (+2 XLM Solver Bounty)"
  );
  txs.push(v1.record);

  // 2. Challenge #2: Zero-Committee Time-Lock Capsule (60 steps, 2 chunks of 30, decryptable via SHA-256(final_y)!)
  const seed2 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:TimeCapsule:SealedBid:2"))], funder.publicKey());
  const proof2 = computeMinRootChain(seed2, 0, 60);
  const secretPlaintext = "SEALED_BID: 420,000 XLM @ 0.258 USDC — UNLOCKED BY PHYSICAL TIME ONLY";
  const key2 = crypto.createHash("sha256").update(proof2.finalBuf).digest();
  const cipher2 = xorStream(Buffer.from(secretPlaintext, "utf8"), key2);

  const c2 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(2), // TimeLockCapsule
      str("Capsule #2 · Zero-Committee Sealed Bid (60 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed2),
      u32(60),
      bytes(cipher2),
      i128(10_000_000), // 1 XLM solver bounty
      i128(50_000_000), // 5 XLM escrowed release
    ],
    funder,
    "Lock Time-Capsule #2 (60 MinRoot Steps · 5 XLM Escrow + Sealed Bid Ciphertext)"
  );
  txs.push(c2.record);

  const v2a = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(2), addr(solver.publicKey()), vecSc(proof2.steps.slice(0, 30).map(bytes))],
    solver,
    "Verify Chunk 1/2 (steps 1..30) on Time-Capsule #2"
  );
  txs.push(v2a.record);

  const v2b = await invoke(
    vdfId,
    "verify_vdf_chunk",
    [u64(2), addr(solver.publicKey()), vecSc(proof2.steps.slice(30, 60).map(bytes))],
    solver,
    "Verify Chunk 2/2 (steps 31..60) -> Time-Capsule #2 UNLOCKED (5 XLM Released + Sealed Bid Decrypted!)"
  );
  txs.push(v2b.record);

  // 3. Challenge #3: Open Live Judge Interactive VDF Time Capsule (40 steps so browser proves live in ~2s!)
  const seed3 = await simRead(vdfId, "derive_seed_fr", [bytes(Buffer.from("Stellar:JudgeLiveVDF:Capsule:3"))], funder.publicKey());
  const proof3 = computeMinRootChain(seed3, 0, 40);
  const judgePlaintext = "CHRONOVDF VERIFIED: ZERO ORACLES · PURE BN254 PHYSICAL TIME ON STELLAR P30";
  const key3 = crypto.createHash("sha256").update(proof3.finalBuf).digest();
  const cipher3 = xorStream(Buffer.from(judgePlaintext, "utf8"), key3);

  const c3 = await invoke(
    vdfId,
    "create_challenge",
    [
      addr(funder.publicKey()),
      addr(XLM_SAC),
      u32(2), // TimeLockCapsule
      str("Capsule #3 · Live Judge Browser VDF Prover (40 Steps)"),
      addr(beneficiary.publicKey()),
      bytes(seed3),
      u32(40),
      bytes(cipher3),
      i128(10_000_000),
      i128(20_000_000),
    ],
    funder,
    "Open Live Judge Capsule #3 (40 MinRoot Steps · 1 XLM Bounty + 2 XLM Escrow)"
  );
  txs.push(c3.record);

  const sol = await simRead(vdfId, "audit_solvency", [addr(XLM_SAC)], funder.publicKey());
  const st = await simRead(vdfId, "get_stats", [], funder.publicKey());

  const dep = {
    version: "1.0.0",
    deployedAt: new Date().toISOString(),
    network: "Stellar Protocol 30 Testnet",
    rpcUrl: RPC_URL,
    mainnetHorizonUrl: "https://horizon.stellar.org",
    xlmSacAddress: XLM_SAC,
    funderAddress: funder.publicKey(),
    beneficiaryAddress: beneficiary.publicKey(),
    solverAddress: solver.publicKey(),
    contract: {
      contractId: vdfId,
      wasmSizeBytes: wasmSize,
      explorerUrl: `https://stellar.expert/explorer/testnet/contract/${vdfId}`,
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
    },
    transactions: txs,
  };

  fs.mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "deployments", "testnet.json"), JSON.stringify(dep, null, 2));
  console.log("\n⏳ CHRONOVDF LIVE TESTNET DEPLOYMENT COMPLETE!");
  console.log("   ChronoVDF:", vdfId, `(${wasmSize} B)`);
  console.log("   Solvency :", dep.solvencySnapshot);
}

main().catch((e) => {
  console.error("❌ CHRONOVDF DEPLOY FAILED:", e);
  process.exit(1);
});
