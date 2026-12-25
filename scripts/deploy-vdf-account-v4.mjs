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
const CHRONO_VDF_ID = "CDSUF66EAYRPGH4N674HMEZTUMFWD2HP2WVOCERPEG6KTJXV7SQXMWHH";
const EXISTING_WASM_HASH = Buffer.from("3a9e2aecbec9efcfd44be6ace41945a51a2af1455a70811b15a41dbcfae1f66b", "hex");
const EXISTING_UNLOCKED_ID = "CBCFASMVXG73YEYNIZVNPR2DS5E54CUQU3BQSAI4YNQ4SLQVQJZEJ53T";
const EXISTING_UNLOCKED_TX = "fc894ed9133f1d8b9380bb1ca7e5211f40c1e44472f0620f670e9c867f95a676";
const EXISTING_UNLOCKED_LEDGER = 6436089;
const server = new rpc.Server(RPC_URL);

async function retry(fn, label) {
  for (let i = 1; i <= 5; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i === 5) throw e;
      console.warn(`[${label}] retry ${i}/5:`, e?.message || e);
      await new Promise((r) => setTimeout(r, i * 2500));
    }
  }
}

async function fundFreshKeypair() {
  const kp = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`Friendbot failed: ${r.status}`);
  await new Promise((res) => setTimeout(res, 2500));
  return kp;
}

async function sendTx(kp, op, label) {
  return retry(async () => {
    const acc = await server.getAccount(kp.publicKey());
    const built = new TransactionBuilder(acc, {
      fee: "500000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(op)
      .setTimeout(120)
      .build();
    const prep = await server.prepareTransaction(built);
    prep.sign(kp);
    const sent = await server.sendTransaction(prep);
    if (sent.status === "ERROR") throw new Error("sendTransaction ERROR: " + JSON.stringify(sent.errorResult));
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const res = await server.getTransaction(sent.hash);
      if (res.status === "SUCCESS") return { hash: sent.hash, ledger: res.ledger, result: res };
      if (res.status === "FAILED") throw new Error("TX FAILED: " + sent.hash);
    }
    throw new Error("TX timeout: " + sent.hash);
  }, label);
}

async function simRead(kp, cid, method, args = []) {
  return retry(async () => {
    const acc = await server.getAccount(kp.publicKey());
    const tx = new TransactionBuilder(acc, { fee: "100000", networkPassphrase: Networks.TESTNET })
      .addOperation(new Contract(cid).call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      throw new Error(`${method} sim error: ${"error" in sim ? sim.error : "unknown"}`);
    }
    return scValToNative(sim.result.retval);
  }, method);
}

async function main() {
  const wasmPath = path.join(ROOT, "target/wasm32v1-none/release/vdf_timelock_account.optimized.wasm");
  const wasmLen = fs.statSync(wasmPath).size;
  const deployer = await fundFreshKeypair();
  console.log("Deployer:", deployer.publicKey());

  const salt2 = crypto.randomBytes(32);
  const deploy2 = await sendTx(
    deployer,
    Operation.createCustomContract({
      address: Address.fromString(deployer.publicKey()),
      wasmHash: EXISTING_WASM_HASH,
      salt: salt2,
      constructorArgs: [
        xdr.ScVal.scvBytes(deployer.rawPublicKey()),
        Address.fromString(CHRONO_VDF_ID).toScVal(),
        nativeToScVal(3n, { type: "u64" }),
        nativeToScVal(false, { type: "bool" }),
        nativeToScVal(false, { type: "bool" }),
      ],
    }),
    "deploy-locked-account"
  );
  const lockedId = Address.fromScVal(deploy2.result.returnValue).toString();
  console.log("VdfTimeLockAccount (Locked Capsule #3):", lockedId, "TX:", deploy2.hash, "Ledger:", deploy2.ledger);

  const st1 = await simRead(deployer, EXISTING_UNLOCKED_ID, "check_vdf_unlock_status");
  const st2 = await simRead(deployer, lockedId, "check_vdf_unlock_status");
  console.log("Account #1 (100k-step Round #1):", { unlocked: st1.unlocked, beaconHex: Buffer.from(st1.beacon_randomness).toString("hex") });
  console.log("Account #2 (Pending Capsule #3):", { unlocked: st2.unlocked, beaconHex: Buffer.from(st2.beacon_randomness).toString("hex") });

  if (!st1.unlocked) throw new Error("Expected Account #1 unlocked!");
  if (st2.unlocked) throw new Error("Expected Account #2 locked!");

  const out = {
    version: "4.0.0",
    deployedAt: new Date().toISOString(),
    chronoVdfContractId: CHRONO_VDF_ID,
    wasmSizeBytes: wasmLen,
    vdfTimeLockAccountUnlocked: {
      contractId: EXISTING_UNLOCKED_ID,
      roundId: 1,
      isOptimistic: true,
      unlocked: st1.unlocked,
      beaconHex: Buffer.from(st1.beacon_randomness).toString("hex"),
      deployTx: EXISTING_UNLOCKED_TX,
      deployLedger: EXISTING_UNLOCKED_LEDGER,
    },
    vdfTimeLockAccountLocked: {
      contractId: lockedId,
      roundId: 3,
      isOptimistic: false,
      unlocked: st2.unlocked,
      deployTx: deploy2.hash,
      deployLedger: deploy2.ledger,
    },
  };
  fs.mkdirSync(path.join(ROOT, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "deployments/v4-account.json"), JSON.stringify(out, null, 2));
  console.log("COMPLETE! SAVED deployments/v4-account.json");
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
