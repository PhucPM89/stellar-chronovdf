import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  Address,
  Contract,
  Keypair,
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
export const maxDuration = 60;

const server = new rpc.Server(DEPLOYMENT.rpcUrl);
const u32 = (n: number) => nativeToScVal(Number(n), { type: "u32" });
const u64 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "u64" });
const i128 = (n: number | bigint) => nativeToScVal(BigInt(n), { type: "i128" });
const str = (s: string) => nativeToScVal(s, { type: "string" });
const addr = (a: string) => Address.fromString(a).toScVal();
const bytes = (buf: Uint8Array | Buffer) => nativeToScVal(Buffer.from(buf), { type: "bytes" });
const vecSc = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);

function loadSecrets(): { funderSecret: string | null; solverSecret: string | null } {
  let funderSecret = process.env.CHRONO_FUNDER_SECRET?.trim() || null;
  let solverSecret = process.env.CHRONO_SOLVER_SECRET?.trim() || null;
  if (!funderSecret || !solverSecret) {
    try {
      const p = path.resolve(process.cwd(), "..", ".secrets.local.json");
      if (fs.existsSync(p)) {
        const j = JSON.parse(fs.readFileSync(p, "utf8"));
        funderSecret = funderSecret || j.funderSecret?.trim() || null;
        solverSecret = solverSecret || j.solverSecret?.trim() || null;
      }
    } catch {
      // ignore serverless
    }
  }
  return { funderSecret, solverSecret };
}

async function simRead(contractId: string, method: string, args: xdr.ScVal[], sourcePub: string) {
  const acc = await server.getAccount(sourcePub);
  const tx = new TransactionBuilder(acc, { fee: "10000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`${method} failed: ${"error" in sim ? sim.error : "unknown"}`);
  }
  return scValToNative(sim.result.retval);
}

async function invokeTx(contractId: string, method: string, args: xdr.ScVal[], signer: Keypair) {
  const acc = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(acc, { fee: "1000000", networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const prep = await server.prepareTransaction(tx);
  prep.sign(signer);
  const sent = await server.sendTransaction(prep);
  if (sent.status === "ERROR") throw new Error(`sendTransaction ERROR: ${JSON.stringify(sent.errorResult)}`);
  let got = await server.getTransaction(sent.hash);
  for (let i = 0; i < 24 && got.status === "NOT_FOUND"; i++) {
    await new Promise((r) => setTimeout(r, 1200));
    got = await server.getTransaction(sent.hash);
  }
  if (got.status !== "SUCCESS") throw new Error(`TX ${sent.hash} status=${got.status}`);
  return {
    txHash: sent.hash,
    ledger: got.ledger,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sent.hash}`,
    retval: got.returnValue ? scValToNative(got.returnValue) : null,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body.action || "");
    const { funderSecret, solverSecret } = loadSecrets();
    if (!funderSecret || !solverSecret) {
      return NextResponse.json({ error: "ChronoVDF relayer secrets not configured" }, { status: 503 });
    }

    const funder = Keypair.fromSecret(funderSecret);
    const solver = Keypair.fromSecret(solverSecret);
    const cid = DEPLOYMENT.contract.contractId;

    if (action === "spawn") {
      const kind = Number(body.kind) === 1 ? 1 : 2;
      const targetSteps = Math.min(100, Math.max(10, Number(body.targetSteps || 40)));
      const seedEntropy = String(body.seedEntropy || `ChronoVDF:Live:${Date.now()}:${Math.random()}`).slice(0, 128);
      const secretMessage = String(body.secretMessage || "SEALED_BID: 150,000 XLM — UNLOCKED BY BN254 MINROOT VDF").slice(0, 120);
      const seedRaw = await simRead(
        cid,
        "derive_seed_fr",
        [bytes(Buffer.from(seedEntropy))],
        funder.publicKey()
      );
      const seedHex = Buffer.from(seedRaw).toString("hex");
      let ct = Buffer.alloc(0);
      if (kind === 2) {
        const pre = computeMinRootRange(seedHex, 0, targetSteps);
        const key = crypto.createHash("sha256").update(Buffer.from(pre.finalHex, "hex")).digest();
        const plainBuf = Buffer.from(secretMessage, "utf8");
        ct = Buffer.alloc(plainBuf.length);
        for (let i = 0; i < plainBuf.length; i++) ct[i] = plainBuf[i] ^ key[i % key.length];
      }

      const res = await invokeTx(
        cid,
        "create_challenge",
        [
          addr(funder.publicKey()),
          addr(DEPLOYMENT.xlmSacAddress),
          u32(kind),
          str(kind === 1 ? `Live VDF Beacon (${targetSteps} Steps)` : `Live Time-Capsule (${targetSteps} Steps)`),
          addr(DEPLOYMENT.beneficiaryAddress),
          bytes(seedRaw),
          u32(targetSteps),
          bytes(ct),
          i128(10_000_000), // 1 XLM solver bounty
          i128(kind === 2 ? 20_000_000 : 0),
        ],
        funder
      );
      return NextResponse.json({
        ok: true,
        action: "spawn",
        kind,
        challengeId: Number(res.retval),
        targetSteps,
        txHash: res.txHash,
        ledger: res.ledger,
        explorerUrl: res.explorerUrl,
        summary:
          kind === 1
            ? `Opened Unbiasable Beacon Round #${Number(res.retval)} (${targetSteps} BN254 Fr steps · 1 XLM solver bounty)`
            : `Locked Time-Capsule #${Number(res.retval)} (${targetSteps} BN254 Fr MinRoot steps · 1 XLM bounty + 2 XLM escrow)`,
      });
    }

    if (action === "verify") {
      const challengeId = Number(body.challengeId || 0);
      const stepHexes: string[] = Array.isArray(body.stepHexes) ? body.stepHexes : [];
      if (!challengeId || stepHexes.length === 0) {
        return NextResponse.json({ error: "challengeId and stepHexes required" }, { status: 400 });
      }
      const stepSc = vecSc(stepHexes.map((h) => bytes(Buffer.from(h, "hex"))));
      const res = await invokeTx(
        cid,
        "verify_vdf_chunk",
        [u64(challengeId), addr(solver.publicKey()), stepSc],
        solver
      );
      const r = res.retval;
      const randHex = r?.beacon_randomness ? Buffer.from(r.beacon_randomness).toString("hex") : "";
      return NextResponse.json({
        ok: true,
        action: "verify",
        challengeId,
        solved: Boolean(r?.solved),
        verifiedSteps: Number(r?.verified_steps || 0),
        targetSteps: Number(r?.target_steps || 0),
        beaconRandomnessHex: randHex,
        txHash: res.txHash,
        ledger: res.ledger,
        explorerUrl: res.explorerUrl,
        summary: `VERIFIED ${stepHexes.length} BN254 MinRoot steps on Protocol 30! Capsule #${challengeId} ${r?.solved ? "UNLOCKED (+1 XLM solver bounty, +2 XLM escrow released)" : "checkpoint saved"}!`,
      });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "ChronoVDF execution failed" },
      { status: 500 }
    );
  }
}
