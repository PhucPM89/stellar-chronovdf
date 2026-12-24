export const DEPLOYMENT = {
  version: "2.0.0",
  network: "Stellar Protocol 30 Testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  mainnetHorizonUrl: "https://horizon.stellar.org",
  xlmSacAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  funderAddress: "GASQEF5QLVMJTRSXKNYDJ5OQUBLBFWF3EKTYR37V5NQBSQBGZEBZPNQX",
  beneficiaryAddress: "GBAOIOHC4C7CCBJUAEFYPBU26BT56HKRVWU6J6G7E6R7UAHCTUR22HKB",
  solverAddress: "GCOMUPC5JBFHUI6VNM2IK3DMRXGYBXEOEK54DF27FDOSRLRTH7F7T3HW",
  watchtowerAddress: "GBYBLJJYAYI32TIDD2F6LMRRKZIZTDTXEZZJ4QZQIG7JFVSLAWS77CXI",
  contract: {
    contractId: "CALLRLIIQHDQN26JKYKWFWI7NAQMHWVLDFHDDI6UH6SG5AV6H3KWNDN7",
    wasmSizeBytes: 34287,
  },
  proofTxs: [
    {
      label: "Mode A · Verify 50 MinRoot Steps in 1 TX → Beacon #1 Finalized (+2 XLM)",
      hash: "1c94e9c08483058d4c7b039437392c9cb5acc8fa0fcb6a884dde715aeeab97ff",
      ledger: 6424101,
    },
    {
      label: "Mode A · Verify Chunk 2/2 (60 Steps) → Capsule #2 Decrypted (+5 XLM Escrow)",
      hash: "e3ddd676ad1cc051a238309cc5414ed79e85191bcaecb40cc1729a2734f320f9",
      ledger: 6424104,
    },
    {
      label: "Mode A · Open Live Judge Capsule #3 (40 MinRoot Steps · Interactive Browser Prover)",
      hash: "653c5e1a14d67e74be0fda0eda3d6aa847f73f4a8c72c5af65d171d225aacb9b",
      ledger: 6424105,
    },
    {
      label: "Mode B · Submit O(1) Optimistic Claim for 25,000 Real Sequential BN254 Fr Steps",
      hash: "be35f466e0849283fa8507258af7d7610747e66d5a0bd5a0495bb38d35176ed1",
      ledger: 6424109,
    },
    {
      label: "Mode B · Finalize 25,000-Step Optimistic VDF #1 in 1 Single O(1) Soroban TX!",
      hash: "319f5d01a3706cb7e041f1b603784bd7dde8af8f7a3a588ade5a7e3bf3c78f51",
      ledger: 6424113,
    },
    {
      label: "Mode B · Cheating Solver Submits Forged Output (Corrupted at Step #11)",
      hash: "3587237c15698fde5c05a4ddda6da94043704f01e1a4ab90cb35fe0f9e688189",
      ledger: 6424115,
    },
    {
      label: "Mode B · Watchtower Opens Bisection Dispute (4 XLM Counter-Bond)",
      hash: "56849e5d4f362822a9f5d9bdd1e9d6c777b3cfc71f3358f6970d9b21e43347aa",
      ledger: 6424116,
    },
    {
      label: "Mode B · Bisect Round 4 Narrows [0, 16] → [10, 11] in ceil(log2 T) Turns",
      hash: "47bfccb27ea160127d3a9c70033f80116324c7af92c14537d03f6d312de16d04",
      ledger: 6424124,
    },
    {
      label: "Mode B · Single-Step bn254.fr_pow Proof Isolates Forged Step #11 → 100% SLASH (+8 XLM!)",
      hash: "911a8d00f7b2ad79ebfd1c07ad57c4fca946a608b3d7865e67197e86948a4589",
      ledger: 6424125,
    },
    {
      label: "Mode C · Settle MEV-Proof Fair Auction #1 Deterministically via IChronoBeacon (+10 XLM)",
      hash: "c8caca1597a6749a1d8cea61b76df6cec4d42e06b993185d554c8e6e81682a63",
      ledger: 6424131,
    },
  ],
} as const;
