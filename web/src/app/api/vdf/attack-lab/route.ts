import { NextResponse } from "next/server";
import {
  Address,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { DEPLOYMENT } from "@/lib/deployment";
import { computeMinRootRange } from "@/lib/minroot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const server = new rpc.Server(DEPLOYMENT.rpcUrl);
const u32 = (n: number) => nativeToScVal(Number(n), { type: "u32" });
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "i128" });
const str = (s: string) => nativeToScVal(s, { type: "string" });
const addr = (a: string) => Address.fromString(a).toScVal();
const bytes = (buf: Uint8Array | Buffer) => nativeToScVal(Buffer.from(buf), { type: "bytes" });
const vecSc = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);

const BN254_R_HEX = "30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001";

async function simCall(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  sourceAcc: Awaited<ReturnType<typeof server.getAccount>>
) {
  const tx = new TransactionBuilder(sourceAcc, { fee: "100000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  return server.simulateTransaction(tx);
}

function errStr(sim: rpc.Api.SimulateTransactionResponse): string {
  if ("error" in sim && typeof sim.error === "string") {
    const m = sim.error.match(/Error\([^)]+\)/);
    return m ? m[0] : sim.error.slice(0, 110);
  }
  return "Unknown error";
}

export async function POST() {
  try {
    const cid = DEPLOYMENT.contract.contractId;
    const sourceAcc = await server.getAccount(DEPLOYMENT.solverAddress);
    const results = [];

    // 1. Control: Live Solvency + Native BN254 Fr Bijection + IChronoBeacon Oracle
    {
      const solSim = await simCall(cid, "audit_solvency", [addr(DEPLOYMENT.xlmSacAddress)], sourceAcc);
      const sol = rpc.Api.isSimulationSuccess(solSim) && solSim.result ? scValToNative(solSim.result.retval) : null;
      const seedHex = "000000000000000000000000000000000000000000000000000000000000002a";
      const { stepHexes } = computeMinRootRange(seedHex, 0, 1);
      const stepSim = await simCall(
        cid,
        "verify_single_step",
        [bytes(Buffer.from(seedHex, "hex")), bytes(Buffer.from(stepHexes[0], "hex")), u32(1)],
        sourceAcc
      );
      const okStep = rpc.Api.isSimulationSuccess(stepSim) && stepSim.result && scValToNative(stepSim.result.retval) === true;
      const beaconSim = await simCall(cid, "get_beacon_randomness", [u64(1), nativeToScVal(true, { type: "bool" })], sourceAcc);
      const okBeacon = rpc.Api.isSimulationSuccess(beaconSim) && Boolean(beaconSim.result);
      const passed = Boolean(sol?.is_solvent) && okStep && okBeacon;
      results.push({
        id: "control-bn254-solvency",
        title: "Control: Solvency + Native BN254 Fr + IChronoBeacon (25,000-Step Mode B)",
        category: "CONTROL",
        expected: "is_solvent == true && verify_single_step == true && IChronoBeacon(Mode B #1) live",
        passed,
        detail: passed
          ? `Live SAC (${(Number(sol.live_balance) / 1e7).toFixed(2)} XLM) == Accounted (${(Number(sol.total_accounted) / 1e7).toFixed(2)} XLM); fr_pow(y,5) & IChronoBeacon #1 verified.`
          : "Control failed",
      });
    }

    // Find an active Open challenge dynamically (fallback to Capsule #3)
    let openChallengeId = 3;
    try {
      const stSim = await simCall(cid, "get_stats", [], sourceAcc);
      if (rpc.Api.isSimulationSuccess(stSim) && stSim.result) {
        const st = scValToNative(stSim.result.retval);
        const total = Number(st.challenge_count || 3);
        for (let id = total; id >= 1; id--) {
          const cSim = await simCall(cid, "get_challenge", [u64(id)], sourceAcc);
          if (rpc.Api.isSimulationSuccess(cSim) && cSim.result) {
            const c = scValToNative(cSim.result.retval);
            if (Number(c.status) === 0) {
              openChallengeId = id;
              break;
            }
          }
        }
      }
    } catch {
      // keep fallback 3
    }

    // 2. Exploit #1: Submit Forged VDF Step Output
    {
      const fakeSteps = vecSc([bytes(Buffer.from("0000000000000000000000000000000000000000000000000000000000001337", "hex"))]);
      const sim = await simCall(cid, "verify_vdf_chunk", [u64(openChallengeId), addr(DEPLOYMENT.solverAddress), fakeSteps], sourceAcc);
      const err = errStr(sim);
      results.push({
        id: "forged-vdf-step",
        title: `Exploit #1: Submit Forged VDF Root on Open Challenge #${openChallengeId}`,
        category: "EXPLOIT",
        expected: "Reject with VdfError::InvalidMinRootStep (#10)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#10"),
        detail: "Cheating prover submits random y claiming y^5 == x + 1 mod r — native Protocol 25 fr_pow(y, 5) rejects deterministically.",
        errorCode: err,
      });
    }

    // 3. Exploit #2: Replay Proof on Already-Solved Beacon #1
    {
      const fakeSteps = vecSc([bytes(Buffer.alloc(32, 1))]);
      const sim = await simCall(cid, "verify_vdf_chunk", [u64(1), addr(DEPLOYMENT.solverAddress), fakeSteps], sourceAcc);
      const err = errStr(sim);
      results.push({
        id: "replay-solved-beacon",
        title: "Exploit #2: Replay Solved Beacon #1 to Double-Drain Bounty",
        category: "EXPLOIT",
        expected: "Reject with VdfError::ChallengeAlreadySolved (#6)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#6"),
        detail: "Once Beacon #1 reaches target_steps and pays its 2 XLM bounty, replaying chunks is atomically blocked.",
        errorCode: err,
      });
    }

    // 4. Exploit #3: Inject Non-Canonical Field Element >= BN254 r
    {
      const sim = await simCall(
        cid,
        "create_challenge",
        [
          addr(DEPLOYMENT.solverAddress),
          addr(DEPLOYMENT.xlmSacAddress),
          u32(1),
          str("NonCanon"),
          addr(DEPLOYMENT.beneficiaryAddress),
          bytes(Buffer.from(BN254_R_HEX, "hex")),
          u32(10),
          bytes(Buffer.alloc(0)),
          i128(10_000_000),
          i128(0),
        ],
        sourceAcc
      );
      const err = errStr(sim);
      results.push({
        id: "non-canonical-fr",
        title: "Exploit #3: Malleability via Non-Canonical Scalar (>= r)",
        category: "EXPLOIT",
        expected: "Reject with VdfError::InvalidFieldElement (#11)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#11"),
        detail: "Attacker submits x = r (which aliases 0 mod r) trying to create malleable beacon hashes — strict canonical < r guard rejects.",
        errorCode: err,
      });
    }

    // 5. Exploit #4: Empty Proof Chunk No-Op Spam
    {
      const sim = await simCall(cid, "verify_vdf_chunk", [u64(openChallengeId), addr(DEPLOYMENT.solverAddress), vecSc([])], sourceAcc);
      const err = errStr(sim);
      results.push({
        id: "empty-chunk-noop",
        title: `Exploit #4: Submit Empty VDF Chunk No-Op on #${openChallengeId}`,
        category: "EXPLOIT",
        expected: "Reject with VdfError::EmptyChunk (#7)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#7"),
        detail: "Contract blocks zero-step proof submissions to prevent state churn.",
        errorCode: err,
      });
    }

    // 6. Exploit #5: Zero-Step Challenge Creation (Bypass Physical Time)
    {
      const sim = await simCall(
        cid,
        "create_challenge",
        [
          addr(DEPLOYMENT.solverAddress),
          addr(DEPLOYMENT.xlmSacAddress),
          u32(1),
          str("ZeroTime"),
          addr(DEPLOYMENT.beneficiaryAddress),
          bytes(Buffer.alloc(32, 2)),
          u32(0),
          bytes(Buffer.alloc(0)),
          i128(10_000_000),
          i128(0),
        ],
        sourceAcc
      );
      const err = errStr(sim);
      results.push({
        id: "zero-steps-bypass",
        title: "Exploit #5: Create 0-Step Instant-Unlock VDF Challenge",
        category: "EXPLOIT",
        expected: "Reject with VdfError::InvalidTargetSteps (#2)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#2"),
        detail: "Challenges must enforce >= 1 sequential MinRoot step.",
        errorCode: err,
      });
    }

    // 7. Exploit #6: Single-Step Domain Index Tampering
    {
      const seedHex = "000000000000000000000000000000000000000000000000000000000000002a";
      const { stepHexes } = computeMinRootRange(seedHex, 0, 1);
      const sim = await simCall(
        cid,
        "verify_single_step",
        [bytes(Buffer.from(seedHex, "hex")), bytes(Buffer.from(stepHexes[0], "hex")), u32(2)],
        sourceAcc
      );
      const ok = rpc.Api.isSimulationSuccess(sim) && sim.result && scValToNative(sim.result.retval) === false;
      results.push({
        id: "domain-step-swap",
        title: "Exploit #6: Step-Index Reordering / Fixed-Point Shortcut",
        category: "EXPLOIT",
        expected: "verify_single_step(x, y_1, step=2) == false",
        passed: ok,
        detail: "Per-step additive round constant `+ i` binds every 5th-root output uniquely to its exact step position.",
        errorCode: ok ? "Returned false (Rejected)" : "Unexpected true",
      });
    }

    // 8. Exploit #7 (Mode B v3.0): Post-Finality Griefing Dispute on Finalized 100,000-Step Optimistic VDF #1
    {
      const sim = await simCall(cid, "open_bisection_dispute", [addr(DEPLOYMENT.solverAddress), u64(1)], sourceAcc);
      const err = errStr(sim);
      results.push({
        id: "modeb-post-finality-dispute",
        title: "Exploit #7 (Mode B): Grief Finalized 100,000-Step Optimistic VDF #1",
        category: "EXPLOIT",
        expected: "Reject with VdfError::InvalidRoundState (#17)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#17"),
        detail: "Once a 100,000-step Optimistic VDF round clears its bounded finality window in O(1) gas, late griefing disputes are atomically rejected.",
        errorCode: err,
      });
    }

    // 9. Exploit #8 (Mode C v2.0): MEV Front-Run Late Bid Commit on Settled Fair Auction #1
    {
      const sim = await simCall(
        cid,
        "commit_fair_bid",
        [addr(DEPLOYMENT.solverAddress), u64(1), bytes(Buffer.alloc(32, 0xaa))],
        sourceAcc
      );
      const err = errStr(sim);
      results.push({
        id: "modec-late-mev-commit",
        title: "Exploit #8 (Mode C): Late MEV Bid Commit After VDF Beacon Solves",
        category: "EXPLOIT",
        expected: "Reject with VdfError::AuctionAlreadySettled (#27)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#27"),
        detail: "Fair Auction blocks late commitments once VDF output is known or settled — zero MEV last-look sniping.",
        errorCode: err,
      });
    }

    // 10. Exploit #9 (Mode D v3.0): MEV Sandwich Order Injection Into Cleared Batch DEX #1
    {
      const sim = await simCall(
        cid,
        "commit_dex_order",
        [addr(DEPLOYMENT.solverAddress), u64(1), bytes(Buffer.alloc(32, 0xbb))],
        sourceAcc
      );
      const err = errStr(sim);
      results.push({
        id: "moded-mev-dex-late-commit",
        title: "Exploit #9 (Mode D v3.0): MEV Sandwich Order Injection After VDF Batch DEX #1 Cleared",
        category: "EXPLOIT",
        expected: "Reject with VdfError::BatchDexAlreadyCleared (#38)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#38"),
        detail: "VDF-Shielded Uniform-Price Batch DEX atomically blocks late order insertion once VDF output exists or clearing settles.",
        errorCode: err,
      });
    }

    // 11. Exploit #10 (Mode D v3.0): Double-Clear Uniform-Price Batch DEX #1
    {
      const sim = await simCall(cid, "clear_batch_dex", [u64(1)], sourceAcc);
      const err = errStr(sim);
      results.push({
        id: "moded-double-clear-dex",
        title: "Exploit #10 (Mode D v3.0): Double-Clear Uniform-Price Batch DEX #1",
        category: "EXPLOIT",
        expected: "Reject with VdfError::BatchDexAlreadyCleared (#38)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#38"),
        detail: "Once uniform clearing price and VDF tie-break randomness settle on-chain, replay clearing is rejected strictly.",
        errorCode: err,
      });
    }

    // 12. Control #2 (v4.0): Verify Dual Live VdfTimeLockAccount (__check_auth) Physical-Time Gates
    {
      const [simUnlocked, simLocked] = await Promise.all([
        simCall(DEPLOYMENT.vdfTimeLockAccounts.unlockedRound1.contractId, "check_vdf_unlock_status", [], sourceAcc),
        simCall(DEPLOYMENT.vdfTimeLockAccounts.lockedCapsule3.contractId, "check_vdf_unlock_status", [], sourceAcc),
      ]);
      const u = rpc.Api.isSimulationSuccess(simUnlocked) && simUnlocked.result ? scValToNative(simUnlocked.result.retval) : null;
      const l = rpc.Api.isSimulationSuccess(simLocked) && simLocked.result ? scValToNative(simLocked.result.retval) : null;
      const ok = Boolean(u?.unlocked === true && l?.unlocked === false);
      results.push({
        id: "v4-vdf-timelock-account-gate",
        title: "Control #2 (v4.0): VdfTimeLockAccount (__check_auth) Physical-Time Gate (100k-Step Unlocked vs Pending Locked)",
        category: "CONTROL",
        expected: "Round #1 (100k-step Finalized VDF) unlocked == true AND Capsule #3 (Pending VDF) unlocked == false",
        passed: ok,
        detail: `VdfTimeLockAccount #1 (${DEPLOYMENT.vdfTimeLockAccounts.unlockedRound1.contractId.slice(0, 8)}…) unlocked=${u?.unlocked} | Account #2 (${DEPLOYMENT.vdfTimeLockAccounts.lockedCapsule3.contractId.slice(0, 8)}…) unlocked=${l?.unlocked}.`,
      });
    }

    // 13. Exploit #11 (v5.0): Replay / Forged Proof on Solved 200,000-Step Non-Interactive Wesolowski RSA-2048 Round #1
    {
      const wesoId = "CBDBK7I7TRDCNUXAGRQAFG36NZM5SCKXQTGRQWGURZDNP3WXMIXADY4Y";
      const sim = await simCall(
        wesoId,
        "submit_wesolowski_proof",
        [
          u64(1),
          addr(DEPLOYMENT.solverAddress),
          bytes(Buffer.alloc(256, 3)),
          bytes(Buffer.alloc(256, 5)),
          nativeToScVal(5, { type: "u32" }),
        ],
        sourceAcc
      );
      const err = errStr(sim);
      results.push({
        id: "v5-wesolowski-rsa2048-replay",
        title: "Exploit #11 (v5.0): Replay Solved 200,000-Step Non-Interactive Wesolowski RSA-2048 VDF Round #1",
        category: "EXPLOIT",
        expected: "Reject with WesoError::RoundAlreadySolved (#3)",
        passed: !rpc.Api.isSimulationSuccess(sim) && err.includes("#3"),
        detail: "Non-Interactive Wesolowski RSA-2048 VDF verified 200,000 sequential 2048-bit squarings in 1 single TX (0.0111 XLM, 0 challenge window) and permanently blocks replays.",
        errorCode: err,
      });
    }

    return NextResponse.json({
      network: DEPLOYMENT.network,
      contractId: cid,
      ranAt: new Date().toISOString(),
      passedCount: results.filter((r) => r.passed).length,
      totalCount: results.length,
      results,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Attack Lab failed" },
      { status: 500 }
    );
  }
}
