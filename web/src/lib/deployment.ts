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
    contractId: "CB53PQLVCM7SNBRUC4WPWEBW4NGFPFE26XIVTMY7F7D5ESL6K6NWRNY3",
    wasmSizeBytes: 34456,
  },
  proofTxs: [
    {
      label: "Mode A · Verify 50 MinRoot Steps in 1 TX → Beacon #1 Finalized (+2 XLM)",
      hash: "e1d77484b869c09f9cdda2af63efe7dc688df11ef24e01d0db2f6db23ff8f0b4",
      ledger: 6432790,
    },
    {
      label: "Mode A · Verify Chunk 2/2 (60 Steps) → Capsule #2 Decrypted (+5 XLM Escrow)",
      hash: "368eaac20198ba2cc3d477831cb76d44b38343a3db703093593f9760b0a1de7a",
      ledger: 6432793,
    },
    {
      label: "Mode A · Open Live Judge Capsule #3 (40 MinRoot Steps · Interactive Browser Prover)",
      hash: "6afb2f21afd1780dff8646f4d4f0c2f0df5546276f344e62d484da24080676cc",
      ledger: 6432794,
    },
    {
      label: "Mode B · Submit O(1) Optimistic Claim for 25,000 Real Sequential BN254 Fr Steps",
      hash: "13b7d76cfc2c82d0b44fd81461f20d2a4a90203d9be233da6572c7de61e56191",
      ledger: 6432798,
    },
    {
      label: "Mode B · Finalize 25,000-Step Optimistic VDF #1 in 1 Single O(1) Soroban TX!",
      hash: "c6efc83795828e5189664dca4f813af8ff2a956133bb1993dd44cd0fd6c94957",
      ledger: 6432802,
    },
    {
      label: "Mode B · Cheating Solver Submits Forged Output (Corrupted at Step #11)",
      hash: "8be2e8b0dda0441ebe74bf439ab3d671cd0216eca7d83b7d21129dbaa76b31ae",
      ledger: 6432804,
    },
    {
      label: "Mode B · Watchtower Opens Bisection Dispute (4 XLM Counter-Bond)",
      hash: "718536d606d39ee26b0ed623118bf975cfe67b3171b71f3fd79e02d03740713a",
      ledger: 6432805,
    },
    {
      label: "Mode B · Bisect Round 4 Narrows [0, 16] → [10, 11] in ceil(log2 T) Turns",
      hash: "ef0e5a886601a7647a9f74276f2d8cbeb4f85922e6b07061ae9ecee2f78dc41f",
      ledger: 6432813,
    },
    {
      label: "Mode B · Single-Step bn254.fr_pow Proof Isolates Forged Step #11 → 100% SLASH (+8 XLM!)",
      hash: "6a06d13863f17d56c4269c051d169fd64d1bbd0882bd98cea61550d0f957c6e2",
      ledger: 6432814,
    },
    {
      label: "Mode C · Settle MEV-Proof Fair Auction #1 Deterministically via IChronoBeacon (+10 XLM)",
      hash: "0a14c292171d0ed2fd9c6e3c7dad54d14d54fd64b102fc9910023e1b9339dca4",
      ledger: 6432820,
    },
  ],
} as const;
