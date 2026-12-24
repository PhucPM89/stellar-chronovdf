import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "testnet.json"), "utf8"));
const server = new rpc.Server(dep.rpcUrl);
const SIM_SRC = Keypair.fromPublicKey(dep.solverAddress).publicKey();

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

function computeFinalY(seedBuf, steps) {
  let cur = be32ToBigInt(seedBuf);
  for (let k = 1; k <= steps; k++) {
    cur = modPow((cur + BigInt(k)) % BN254_R, BN254_D, BN254_R);
  }
  return bigIntToBe32(cur);
}

async function simRead(contractId, method, args = []) {
  const acc = await server.getAccount(SIM_SRC);
  const tx = new TransactionBuilder(acc, { fee: "10000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const res = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(res) || !res.result) {
    throw new Error(`${method} sim failed: ${res.error}`);
  }
  return scValToNative(res.result.retval);
}

async function scanOnce() {
  const cid = dep.contract.contractId;
  const stats = await simRead(cid, "get_stats");
  const optCount = Number(stats.optimistic_round_count || 0);
  console.log(`🔭 ChronoVDF v2.0 Autonomous Watchtower & Solver Scan — Contract ${cid}`);
  console.log(`   Scanning ${optCount} Optimistic VDF rounds for claim integrity & fraud opportunities...`);

  const statusMap = ["Open", "Claimed", "Disputed", "Finalized"];
  for (let id = 1; id <= optCount; id++) {
    const r = await simRead(cid, "get_optimistic_round", [nativeToScVal(BigInt(id), { type: "u64" })]);
    const statusName = statusMap[Number(r.status)] || String(r.status);
    const steps = Number(r.target_steps);
    const t0 = performance.now();
    const expectedY = computeFinalY(Buffer.from(r.seed_x0), steps);
    const ms = (performance.now() - t0).toFixed(1);
    const claimedHex = Buffer.from(r.claimed_final_y).toString("hex");
    const expectedHex = expectedY.toString("hex");
    const isZero = /^0+$/.test(claimedHex);
    const verdict = isZero
      ? Number(r.slash_count) > 0
        ? `CHEATER ALREADY SLASHED (${r.slash_count}x) & RE-OPENED FOR HONEST SOLVERS ⚔️`
        : "OPEN FOR PERMISSIONLESS SOLVER ⏳"
      : claimedHex === expectedHex
      ? "HONEST CLAIM VERIFIED ✅"
      : "FRAUD DETECTED ⚔️ (SLASHABLE!)";
    console.log(`   Round #${id} [${statusName}] · ${steps.toLocaleString()} steps · recomputed in ${ms}ms · ${verdict}`);
  }
}

const once = process.argv.includes("--once");
if (once) {
  scanOnce().catch((e) => {
    console.error("❌ Watchtower scan failed:", e);
    process.exit(1);
  });
} else {
  console.log("Running ChronoVDF Watchtower in continuous polling mode (pass --once for single zero-key scan)...");
  scanOnce().catch((e) => console.error(e));
  setInterval(() => scanOnce().catch((e) => console.error(e)), 15_000);
}
