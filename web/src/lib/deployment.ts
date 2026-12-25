export const DEPLOYMENT = {
  version: "4.0.0",
  network: "Stellar Protocol 30 Testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  mainnetHorizonUrl: "https://horizon.stellar.org",
  xlmSacAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  funderAddress: "GASQEF5QLVMJTRSXKNYDJ5OQUBLBFWF3EKTYR37V5NQBSQBGZEBZPNQX",
  beneficiaryAddress: "GBAOIOHC4C7CCBJUAEFYPBU26BT56HKRVWU6J6G7E6R7UAHCTUR22HKB",
  solverAddress: "GCOMUPC5JBFHUI6VNM2IK3DMRXGYBXEOEK54DF27FDOSRLRTH7F7T3HW",
  watchtowerAddress: "GBYBLJJYAYI32TIDD2F6LMRRKZIZTDTXEZZJ4QZQIG7JFVSLAWS77CXI",
  contract: {
    contractId: "CDSUF66EAYRPGH4N674HMEZTUMFWD2HP2WVOCERPEG6KTJXV7SQXMWHH",
    wasmSizeBytes: 46686,
  },
  vdfTimeLockAccounts: {
    wasmSizeBytes: 15992,
    unlockedRound1: {
      contractId: "CBCFASMVXG73YEYNIZVNPR2DS5E54CUQU3BQSAI4YNQ4SLQVQJZEJ53T",
      roundId: 1,
      isOptimistic: true,
      deployTx: "fc894ed9133f1d8b9380bb1ca7e5211f40c1e44472f0620f670e9c867f95a676",
      deployLedger: 6436089,
    },
    lockedCapsule3: {
      contractId: "CCIVIW4DYROV3NPUZWR3B6NKNMOQOUUIKAZQUS6RXOSHMEJGWYYWONXM",
      roundId: 3,
      isOptimistic: false,
      deployTx: "796a29a230b78185f51cbffec7aae9d4d7b56e55ba7f826f5c4609c5adcb895f",
      deployLedger: 6436105,
    },
  },
  proofTxs: [
    {
      label: "Mode A · Verify 50 MinRoot Steps in 1 TX → Beacon #1 Finalized (+2 XLM)",
      hash: "75576ca17aeaf40ac81c2675f41b9b5ba5ce3206a0eace165265eb516cedb458",
      ledger: 6433433,
    },
    {
      label: "Mode A · Verify Chunk 2/2 (60 Steps) → Capsule #2 Decrypted (+5 XLM Escrow)",
      hash: "c19c86dc5da5122f6f699c8b5c7db0ce6e46d92a85574a6f4462287f93e5c348",
      ledger: 6433436,
    },
    {
      label: "Mode A · Open Live Judge Capsule #3 (40 MinRoot Steps · Interactive Browser Prover)",
      hash: "339c874d61a91fbf6eac7c11427f395aa2a7b070a307107e24eacbd38ef01e57",
      ledger: 6433437,
    },
    {
      label: "v3.0 Mode B · Submit O(1) Claim for 100,000 Real Sequential BN254 Fr Steps (18.21s real wall-clock)",
      hash: "7810491b269cc7b0046d518a0ec26bb1a11154d67c89a0d325693488f58d2e25",
      ledger: 6433443,
    },
    {
      label: "v3.0 Mode B · Finalize 100,000-Step Real MinRoot VDF #1 in 1 Single O(1) Soroban TX!",
      hash: "a91fcd59e792d72ad22b86f3833e8171c17bbdbf3553345a84a7fe54251c0744",
      ledger: 6433447,
    },
    {
      label: "v3.0 Mode B · Cheating Solver Submits Forged 256-Step Output (Corrupted at Step #173)",
      hash: "36a18ccfb24a17e4432e3731260e54148ffa45b4da3a0f3b493dc7448ecba547",
      ledger: 6433449,
    },
    {
      label: "v3.0 Mode B · Watchtower Opens 16-ary (k=16) Bisection Dispute (4 XLM Bond)",
      hash: "b9bab2d88346e8e18bb9fc46c2b03bc1de9b98c35c3e18eb76cc68d4a0256862",
      ledger: 6433450,
    },
    {
      label: "v3.0 Mode B · 16-ary Round 2 Collapses [0, 256] → [172, 173] in ONLY 2 Rounds (4x Faster Than Binary!)",
      hash: "94dbed55e99d6e4c11a8f5e0c29e1fd53d5fa801972d6e9b8597e48b11867cc0",
      ledger: 6433454,
    },
    {
      label: "v3.0 Mode B · Single-Step bn254.fr_pow Proof Isolates Forged Step #173 in 2 Rounds → 100% SLASH (+8 XLM!)",
      hash: "30d30c5ed42d368865a9759e17aeb10d5e01f82bca8c5e3170535c7ef9dd80aa",
      ledger: 6433455,
    },
    {
      label: "v3.0 Mode D · LIVE VDF-Shielded Uniform-Price Batch Clearing DEX Settled (100 Matched Vol, 0 MEV Sandwich!)",
      hash: "a841d161d48167fad5003dd3b74654e31b061033147edc455795d3dc884dd5ac",
      ledger: 6433471,
    },
  ],
} as const;
