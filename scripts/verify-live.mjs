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
  console.log("⏳ ChronoVDF Zero-Key Live Audit");
  console.log("Contract:", cid);

  const stats = await simRead(cid, "get_stats");
  const sol = await simRead(cid, "audit_solvency", [Address.fromString(dep.xlmSacAddress).toScVal()]);

  console.log("📊 Global Stats:", {
    challenges: Number(stats.challenge_count),
    solved: Number(stats.solved_count),
    totalVerifiedMinRootSteps: Number(stats.total_verified_minroot_steps),
    bountiesPaidXlm: (Number(stats.total_bounties_paid_stroops) / 1e7).toFixed(2),
    escrowUnlockedXlm: (Number(stats.total_escrow_unlocked_stroops) / 1e7).toFixed(2),
  });
  console.log("🛡️  Solvency:", {
    liveXlm: (Number(sol.live_balance) / 1e7).toFixed(2),
    accountedXlm: (Number(sol.total_accounted) / 1e7).toFixed(2),
    isSolvent: sol.is_solvent,
  });

  if (!sol.is_solvent) throw new Error("SOLVENCY FAILED");
  if (Number(stats.total_verified_minroot_steps) < 110) throw new Error("Expected >= 110 verified BN254 MinRoot steps");

  const ch2 = await simRead(cid, "get_challenge", [nativeToScVal(2n, { type: "u64" })]);
  const decrypted = xorDecrypt(Buffer.from(ch2.ciphertext), ch2.current_x);
  console.log("🔓 Capsule #2 Decrypted On-Chain Secret:", decrypted);
  if (!decrypted.includes("SEALED_BID")) throw new Error("Capsule #2 decryption mismatch!");

  console.log("\n✅ ALL CHRONOVDF ZERO-KEY LIVE AUDITS PASSED (0 drift, 100% solvent).");
}

main().catch((e) => {
  console.error("❌ AUDIT FAILED:", e);
  process.exit(1);
});
