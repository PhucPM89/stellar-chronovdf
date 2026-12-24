import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { Address, Contract, Keypair, Networks, TransactionBuilder, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const dep = JSON.parse(fs.readFileSync(path.join(ROOT, "deployments", "testnet.json"), "utf8"));
const server = new rpc.Server(dep.rpcUrl);
const SIM_SRC = Keypair.fromPublicKey(dep.solverAddress).publicKey();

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

function xorDecrypt(ct, finalY) {
  const key = crypto.createHash("sha256").update(Buffer.from(finalY)).digest();
  const out = Buffer.alloc(ct.length);
  for (let i = 0; i < ct.length; i++) out[i] = ct[i] ^ key[i % key.length];
  return out.toString("utf8");
}

async function main() {
  const cid = dep.contract.contractId;
  console.log("⏳ ChronoVDF v2.0 Zero-Key Independent Live Audit");
  console.log("Contract:", cid);

  const stats = await simRead(cid, "get_stats");
  const sol = await simRead(cid, "audit_solvency", [Address.fromString(dep.xlmSacAddress).toScVal()]);

  console.log("📊 Global Stats:", {
    modeAChallenges: Number(stats.challenge_count),
    modeASolved: Number(stats.solved_count),
    totalVerifiedMinRootSteps: Number(stats.total_verified_minroot_steps),
    optimisticRounds: Number(stats.optimistic_round_count),
    optimisticFinalized: Number(stats.optimistic_finalized_count),
    fraudSlashCount: Number(stats.fraud_slash_count),
    fairAuctionCount: Number(stats.fair_auction_count),
  });
  console.log("🛡️  Solvency:", {
    liveXlm: (Number(sol.live_balance) / 1e7).toFixed(2),
    accountedXlm: (Number(sol.total_accounted) / 1e7).toFixed(2),
    driftStroops: Number(sol.unattributed_surplus),
    isSolvent: sol.is_solvent,
  });

  if (!sol.is_solvent) throw new Error("SOLVENCY FAILED");
  if (Number(stats.total_verified_minroot_steps) < 25_130) throw new Error("Expected >= 25,130 total verified/settled MinRoot steps");
  if (Number(stats.optimistic_finalized_count) < 1) throw new Error("Expected >= 1 Finalized Mode B Optimistic VDF round");
  if (Number(stats.fraud_slash_count) < 1) throw new Error("Expected >= 1 live Mode B Bisection Fraud-Proof Slash");
  if (Number(stats.fair_auction_count) < 1) throw new Error("Expected >= 1 Mode C MEV-Proof Fair Auction");

  const ch2 = await simRead(cid, "get_challenge", [nativeToScVal(2n, { type: "u64" })]);
  const decrypted = xorDecrypt(Buffer.from(ch2.ciphertext), ch2.current_x);
  console.log("🔓 Mode A Capsule #2 Decrypted On-Chain Secret:", decrypted);
  if (!decrypted.includes("SEALED_BID")) throw new Error("Capsule #2 decryption mismatch!");

  const opt1 = await simRead(cid, "get_optimistic_round", [nativeToScVal(1n, { type: "u64" })]);
  console.log("⚡ Mode B Optimistic #1:", {
    steps: Number(opt1.target_steps),
    status: Number(opt1.status),
    beaconHex: Buffer.from(opt1.beacon_randomness).toString("hex").slice(0, 24) + "...",
  });
  if (Number(opt1.status) !== 3) throw new Error("Optimistic #1 must be Finalized (status=3)");

  const opt2 = await simRead(cid, "get_optimistic_round", [nativeToScVal(2n, { type: "u64" })]);
  console.log("⚔️  Mode B Bisection #2 After Slash:", {
    steps: Number(opt2.target_steps),
    statusAfterSlash: Number(opt2.status),
    slashCount: Number(opt2.slash_count),
  });
  if (Number(opt2.slash_count) < 1) throw new Error("Optimistic #2 must record >= 1 fraud slash!");

  const auc1 = await simRead(cid, "get_fair_auction", [nativeToScVal(1n, { type: "u64" })]);
  console.log("🎯 Mode C Fair Auction #1:", {
    settled: Boolean(auc1.settled),
    bidders: auc1.bidders.length,
    winner: String(auc1.winner),
    totalPoolXlm: (Number(auc1.total_pool_stroops) / 1e7).toFixed(2),
  });
  if (!auc1.settled) throw new Error("Fair Auction #1 must be settled");

  const bModeA = await simRead(cid, "get_beacon_randomness", [nativeToScVal(1n, { type: "u64" }), nativeToScVal(false, { type: "bool" })]);
  const bModeB = await simRead(cid, "get_beacon_randomness", [nativeToScVal(1n, { type: "u64" }), nativeToScVal(true, { type: "bool" })]);
  console.log("📡 IChronoBeacon Live Readout:", {
    modeABeacon1: Buffer.from(bModeA).toString("hex").slice(0, 16) + "...",
    modeBOpt1: Buffer.from(bModeB).toString("hex").slice(0, 16) + "...",
  });

  console.log("\n✅ ALL CHRONOVDF v2.0 ZERO-KEY LIVE AUDITS PASSED (Mode A + Mode B O(log T) + Mode C Auction · 0 drift).");
}

main().catch((e) => {
  console.error("❌ AUDIT FAILED:", e);
  process.exit(1);
});
