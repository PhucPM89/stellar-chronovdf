import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { DEPLOYMENT } from "@/lib/deployment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const server = new rpc.Server(DEPLOYMENT.rpcUrl);

async function simRead(
  contractId: string,
  method: string,
  args: ReturnType<typeof nativeToScVal>[],
  sourceAcc: Awaited<ReturnType<typeof server.getAccount>>
) {
  const tx = new TransactionBuilder(sourceAcc, {
    fee: "10000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`${method} failed: ${"error" in sim ? sim.error : "unknown"}`);
  }
  return scValToNative(sim.result.retval);
}

function xorDecrypt(ctBuf: Buffer, finalYBuf: Buffer): string {
  if (!ctBuf.length) return "";
  const key = crypto.createHash("sha256").update(finalYBuf).digest();
  const out = Buffer.alloc(ctBuf.length);
  for (let i = 0; i < ctBuf.length; i++) out[i] = ctBuf[i] ^ key[i % key.length];
  return out.toString("utf8");
}

export async function GET() {
  try {
    const cid = DEPLOYMENT.contract.contractId;
    const sourceAcc = await server.getAccount(DEPLOYMENT.solverAddress);

    const [stats, sol] = await Promise.all([
      simRead(cid, "get_stats", [], sourceAcc),
      simRead(cid, "audit_solvency", [Address.fromString(DEPLOYMENT.xlmSacAddress).toScVal()], sourceAcc),
    ]);

    const count = Number(stats.challenge_count || 0);
    const ids = new Set<number>();
    for (let i = 1; i <= Math.min(3, count); i++) ids.add(i);
    for (let i = Math.max(1, count - 6); i <= count; i++) ids.add(i);

    const challenges = await Promise.all(
      Array.from(ids)
        .sort((a, b) => a - b)
        .map(async (id) => {
          const c = await simRead(cid, "get_challenge", [nativeToScVal(BigInt(id), { type: "u64" })], sourceAcc);
          const solved = Number(c.status) === 1;
          const ctBuf = Buffer.from(c.ciphertext || []);
          const curXBuf = Buffer.from(c.current_x);
          const decryptedText = solved && ctBuf.length > 0 ? xorDecrypt(ctBuf, curXBuf) : null;
          return {
            id: Number(c.id),
            kind: Number(c.kind) === 1 ? "RandomnessBeacon" : "TimeLockCapsule",
            label: String(c.label),
            seedX0Hex: Buffer.from(c.seed_x0).toString("hex"),
            currentXHex: curXBuf.toString("hex"),
            verifiedSteps: Number(c.verified_steps),
            targetSteps: Number(c.target_steps),
            ciphertextHex: ctBuf.toString("hex"),
            decryptedText,
            solverBountyXlm: Number(c.solver_bounty) / 1e7,
            lockedEscrowXlm: Number(c.locked_escrow) / 1e7,
            status: solved ? "Solved" : "Open",
            createdLedger: Number(c.created_ledger),
            solvedLedger: Number(c.solved_ledger),
            beaconRandomnessHex: Buffer.from(c.beacon_randomness).toString("hex"),
          };
        })
    );

    return NextResponse.json({
      network: DEPLOYMENT.network,
      ledgerSequence: Number(stats.ledger_sequence || sol.ledger_sequence || 0),
      contractId: cid,
      wasmSizeBytes: DEPLOYMENT.contract.wasmSizeBytes,
      stats: {
        challengeCount: count,
        solvedCount: Number(stats.solved_count || 0),
        totalVerifiedMinRootSteps: Number(stats.total_verified_minroot_steps || 0),
        totalBountiesPaidXlm: Number(stats.total_bounties_paid_stroops || 0) / 1e7,
        totalEscrowUnlockedXlm: Number(stats.total_escrow_unlocked_stroops || 0) / 1e7,
      },
      solvency: {
        liveXlm: Number(sol.live_balance || 0) / 1e7,
        accountedXlm: Number(sol.total_accounted || 0) / 1e7,
        isSolvent: Boolean(sol.is_solvent),
      },
      challenges,
      proofTxs: DEPLOYMENT.proofTxs,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load ChronoVDF state" },
      { status: 500 }
    );
  }
}
