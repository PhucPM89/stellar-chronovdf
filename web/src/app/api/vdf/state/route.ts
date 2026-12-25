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

const OPT_STATUS = ["Open", "Claimed", "Disputed", "Finalized"] as const;

export async function GET() {
  try {
    const cid = DEPLOYMENT.contract.contractId;
    const sourceAcc = await server.getAccount(DEPLOYMENT.solverAddress);

    const wesoId = "CBDBK7I7TRDCNUXAGRQAFG36NZM5SCKXQTGRQWGURZDNP3WXMIXADY4Y";
    const [stats, sol, batchDex1, vdfAcctUnlocked, vdfAcctLocked, wesoStats] = await Promise.all([
      simRead(cid, "get_stats", [], sourceAcc),
      simRead(cid, "audit_solvency", [Address.fromString(DEPLOYMENT.xlmSacAddress).toScVal()], sourceAcc),
      simRead(cid, "get_batch_dex", [nativeToScVal(1n, { type: "u64" })], sourceAcc).catch(() => null),
      simRead(DEPLOYMENT.vdfTimeLockAccounts.unlockedRound1.contractId, "check_vdf_unlock_status", [], sourceAcc).catch(() => null),
      simRead(DEPLOYMENT.vdfTimeLockAccounts.lockedCapsule3.contractId, "check_vdf_unlock_status", [], sourceAcc).catch(() => null),
      simRead(wesoId, "get_stats", [], sourceAcc).catch(() => null),
    ]);

    const count = Number(stats.challenge_count || 0);
    const ids = new Set<number>();
    for (let i = 1; i <= Math.min(4, count); i++) ids.add(i);
    for (let i = Math.max(1, count - 4); i <= count; i++) ids.add(i);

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

    const optCount = Number(stats.optimistic_round_count || 0);
    const optimisticRounds = await Promise.all(
      Array.from({ length: Math.min(optCount, 6) }, (_, idx) => idx + 1).map(async (id) => {
        const r = await simRead(cid, "get_optimistic_round", [nativeToScVal(BigInt(id), { type: "u64" })], sourceAcc);
        const statusStr =
          Number(r.status) === 0 && Number(r.slash_count) > 0
            ? "Slashed & Re-Opened"
            : OPT_STATUS[Number(r.status)] || "Open";
        return {
          id: Number(r.id),
          label: String(r.label),
          targetSteps: Number(r.target_steps),
          disputeWindow: Number(r.challenge_window_ledgers),
          solverBountyXlm: Number(r.solver_bounty) / 1e7,
          bondAmountXlm: Number(r.required_bond) / 1e7,
          status: statusStr,
          slashCount: Number(r.slash_count || 0),
          seedX0Hex: Buffer.from(r.seed_x0).toString("hex"),
          claimedFinalYHex: Buffer.from(r.claimed_final_y).toString("hex"),
          beaconRandomnessHex: Buffer.from(r.beacon_randomness).toString("hex"),
          claimLedger: Number(r.claim_ledger),
          finalizedLedger: Number(r.finalized_ledger),
        };
      })
    );

    const aucCount = Number(stats.fair_auction_count || 0);
    const fairAuctions = await Promise.all(
      Array.from({ length: Math.min(aucCount, 6) }, (_, idx) => idx + 1).map(async (id) => {
        const a = await simRead(cid, "get_fair_auction", [nativeToScVal(BigInt(id), { type: "u64" })], sourceAcc);
        return {
          id: Number(a.id),
          label: String(a.label),
          vdfMode: Boolean(a.is_optimistic_vdf) ? "Mode B (Optimistic)" : "Mode A (Direct)",
          vdfId: Number(a.vdf_round_id),
          entryStakeXlm: Number(a.entry_stake) / 1e7,
          prizePoolXlm: Number(a.total_pool_stroops) / 1e7,
          commitsCount: Array.isArray(a.bidders) ? a.bidders.length : 0,
          settled: Boolean(a.settled),
          winner: String(a.winner),
          beaconUsedHex: Buffer.from(a.winning_randomness).toString("hex"),
        };
      })
    );

    const settledOptSteps = optimisticRounds
      .filter((r) => r.status === "Finalized")
      .reduce((acc, r) => acc + r.targetSteps, 0);

    return NextResponse.json({
      version: DEPLOYMENT.version,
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
        optimisticRoundCount: optCount,
        optimisticFinalizedCount: Number(stats.optimistic_finalized_count || 0),
        totalOptimisticStepsSettled: settledOptSteps,
        fraudSlashCount: Number(stats.fraud_slash_count || 0),
        k16BisectionTurns: Number(stats.k16_bisection_turns || 0),
        batchDexCount: Number(stats.batch_dex_count || 0),
        fairAuctionCount: aucCount,
        fairAuctionsSettled: fairAuctions.filter((a) => a.settled).length,
      },
      batchDex1: batchDex1
        ? {
            id: Number(batchDex1.id || 1),
            label: String(batchDex1.label || "Mode D Batch DEX #1"),
            cleared: Boolean(batchDex1.cleared),
            clearingPrice: Number(batchDex1.clearing_price || 0),
            matchedVolume: Number(batchDex1.total_matched_volume || 0),
            filledOrdersCount: Number(batchDex1.filled_orders_count || 0),
            ordersCount: Array.isArray(batchDex1.orders) ? batchDex1.orders.length : 0,
            vdfRoundId: Number(batchDex1.vdf_round_id || 0),
          }
        : null,
      vdfTimeLockAccounts: {
        unlockedRound1: {
          contractId: DEPLOYMENT.vdfTimeLockAccounts.unlockedRound1.contractId,
          roundId: 1,
          unlocked: Boolean(vdfAcctUnlocked?.unlocked),
          beaconHex: vdfAcctUnlocked?.beacon_randomness
            ? Buffer.from(vdfAcctUnlocked.beacon_randomness).toString("hex").slice(0, 16) + "…"
            : null,
        },
        lockedCapsule3: {
          contractId: DEPLOYMENT.vdfTimeLockAccounts.lockedCapsule3.contractId,
          roundId: 3,
          unlocked: Boolean(vdfAcctLocked?.unlocked),
        },
      },
      solvency: {
        liveXlm: Number(sol.live_balance || 0) / 1e7,
        accountedXlm: Number(sol.total_accounted || 0) / 1e7,
        isSolvent: Boolean(sol.is_solvent),
      },
      wesolowskiV5: wesoStats
        ? {
            contractId: wesoId,
            roundCount: Number(wesoStats.round_count || 0),
            solvedCount: Number(wesoStats.solved_count || 0),
            totalRsa2048Squarings: Number(wesoStats.total_rsa2048_squarings || 0),
            bondedDexCount: Number(wesoStats.bonded_dex_count || 0),
            totalNonRevealersSlashed: Number(wesoStats.total_non_revealers_slashed || 0),
            totalBondsSlashedXlm: Number(wesoStats.total_bonds_slashed_stroops || 0) / 1e7,
          }
        : null,
      challenges,
      optimisticRounds,
      fairAuctions,
      proofTxs: DEPLOYMENT.proofTxs,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load ChronoVDF state" },
      { status: 500 }
    );
  }
}
