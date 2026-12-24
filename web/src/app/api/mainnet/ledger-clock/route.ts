import crypto from "node:crypto";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BN254_R = 0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001n;

let lastLedgersCache: Record<string, unknown> | null = null;

async function fetchMainnetLedgers(): Promise<Record<string, unknown>> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch("https://horizon.stellar.org/ledgers?order=desc&limit=8", {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(7000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Horizon Mainnet returned HTTP ${res.status}`);
      const json = (await res.json()) as Record<string, unknown>;
      lastLedgersCache = json;
      return json;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (lastLedgersCache) return lastLedgersCache;
  throw lastErr instanceof Error ? lastErr : new Error("Horizon Mainnet unreachable");
}

export async function GET() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const json = (await fetchMainnetLedgers()) as any;
    const records = (json?._embedded?.records || []).map(
      (r: { sequence: number; hash: string; closed_at: string; successful_transaction_count: number; protocol_version: number }) => {
        const digest = crypto.createHash("sha256").update(Buffer.from(r.hash, "hex")).digest("hex");
        const canonicalFr = (BigInt("0x" + digest) % BN254_R).toString(16).padStart(64, "0");
        return {
          sequence: Number(r.sequence),
          hash: r.hash,
          closedAt: r.closed_at,
          txCount: Number(r.successful_transaction_count || 0),
          protocolVersion: Number(r.protocol_version || 0),
          derivedSeedFr: canonicalFr,
        };
      }
    );

    let avgLedgerSec = 5.2;
    if (records.length >= 2) {
      const tNewest = new Date(records[0].closedAt).getTime();
      const tOldest = new Date(records[records.length - 1].closedAt).getTime();
      avgLedgerSec = Math.max(1, (tNewest - tOldest) / 1000 / (records.length - 1));
    }

    return NextResponse.json({
      source: "horizon.stellar.org (Stellar Public Mainnet)",
      fetchedAt: new Date().toISOString(),
      latestLedger: records[0] || null,
      avgLedgerSec: Number(avgLedgerSec.toFixed(2)),
      ledgers: records,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch Mainnet ledger clock" },
      { status: 500 }
    );
  }
}
