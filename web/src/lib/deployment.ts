export const DEPLOYMENT = {
  version: "1.0.0",
  network: "Stellar Protocol 30 Testnet",
  rpcUrl: "https://soroban-testnet.stellar.org",
  mainnetHorizonUrl: "https://horizon.stellar.org",
  xlmSacAddress: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  funderAddress: "GASQEF5QLVMJTRSXKNYDJ5OQUBLBFWF3EKTYR37V5NQBSQBGZEBZPNQX",
  beneficiaryAddress: "GBAOIOHC4C7CCBJUAEFYPBU26BT56HKRVWU6J6G7E6R7UAHCTUR22HKB",
  solverAddress: "GCOMUPC5JBFHUI6VNM2IK3DMRXGYBXEOEK54DF27FDOSRLRTH7F7T3HW",
  contract: {
    contractId: "CAWECZPCXFOWAMKRRAQOGC46OCU3LW75I5TIDNGUNHMWBZEHW5KT32ES",
    wasmSizeBytes: 14018,
  },
  proofTxs: [
    {
      label: "Open Beacon Round #1 (50 BN254 Fr MinRoot Steps · 2 XLM Bounty)",
      hash: "59a4b11e087f005e09f1595dee9ea7b034c55f5a3ccd76088ef6c4546f794385",
      ledger: 6419065,
    },
    {
      label: "Verify 50 MinRoot BN254 Fr steps in 1 TX → Beacon #1 Unbiasable Randomness Finalized (+2 XLM)",
      hash: "08dcdbedeff6d1f37e6db8c94fde86f7278da6ef0978cf710fbad1f26422515d",
      ledger: 6419066,
    },
    {
      label: "Lock Time-Capsule #2 (60 MinRoot Steps · 5 XLM Escrow + Sealed Bid Ciphertext)",
      hash: "b51c05ffa4039e70df77c2fe90498156c5b19fc01e33cb3c7a9313d46f036182",
      ledger: 6419067,
    },
    {
      label: "Verify Chunk 1/2 (steps 1..30) on Time-Capsule #2 via Protocol 25 fr_pow(y, 5)",
      hash: "0874c02fa7f368831ba6155a81d0661f309118cfb378c25f58bea31c93b7b492",
      ledger: 6419068,
    },
    {
      label: "Verify Chunk 2/2 (steps 31..60) → Time-Capsule #2 UNLOCKED (5 XLM Released + Sealed Bid Decrypted!)",
      hash: "d2ee2489acf0970e43d78dd32a9bd8e7b8eb42777d8a34f75298ce511b26fefe",
      ledger: 6419069,
    },
    {
      label: "Open Live Judge Capsule #3 (40 MinRoot Steps · 1 XLM Bounty + 2 XLM Escrow)",
      hash: "ff7646eebd94e26129ac3eda2f0376f437c28a2771eeb8647df5024cb2fd0255",
      ledger: 6419070,
    },
  ],
} as const;
