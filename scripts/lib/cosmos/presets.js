/**
 * Known Cosmos SDK chains in the shape of a chains[] entry (config/projects/<slug>.json), for the probe script and
 * for onboarding. The public LCDs listed here were measured in the Phase 6a spike: denom_owners pages work on them,
 * and rest.cronos.org and rest.mainnet.crypto.org are Cloudflare-blocked for that query.
 */
export const COSMOS_CHAIN_PRESETS = Object.freeze({
  "cronos-pos": Object.freeze({
    key: "cronos-pos",
    name: "Cronos POS",
    vm: "cosmos",
    chainId: "crypto-org-chain-mainnet-1",
    asset: Object.freeze({ kind: "native", decimals: 8 }),
    symbol: "CRO",
    denom: "basecro",
    bech32Prefix: "cro",
    addressFormat: "bech32",
    staking: "cosmos",
    lcdUrls: Object.freeze(["https://cryptocom-api.polkachu.com", "https://rest-cryptoorgchain.ecostake.com"]),
    explorer: "https://mintscan.io/crypto-org",
  }),
  kava: Object.freeze({
    key: "kava",
    name: "Kava",
    vm: "cosmos",
    chainId: "kava_2222-10",
    asset: Object.freeze({ kind: "native", decimals: 6 }),
    symbol: "KAVA",
    denom: "ukava",
    bech32Prefix: "kava",
    addressFormat: "bech32",
    staking: "cosmos",
    // SDK 0.47: the tx search takes the repeated `events` form, not `query` (flowScan.js txSearchPath).
    txSearch: "events",
    // Module accounts beyond the standard ones (modules.js), with how each is classified (protocol-controlled = treasury,
    // user funds held by a module = escrow). All eight hold bank ukava.
    moduleAccounts: Object.freeze([
      Object.freeze({ name: "kavadist", class: "treasury", label: "Kava inflation distribution account (kavadist module)" }),
      Object.freeze({ name: "swap", class: "escrow", label: "Kava Swap pool funds (swap module)" }),
      Object.freeze({ name: "liquid", class: "escrow", label: "Kava liquid staking funds (liquid module)" }),
      Object.freeze({ name: "cdp", class: "escrow", label: "Kava CDP collateral (cdp module)" }),
      Object.freeze({ name: "hard", class: "escrow", label: "Kava Hard money market funds (hard module)" }),
      Object.freeze({ name: "evmutil", class: "escrow", label: "Kava EVM utility account (evmutil module; backs the EVM ukava conversions)" }),
      Object.freeze({ name: "community", class: "treasury", label: "Kava community pool (community module)" }),
      Object.freeze({ name: "savings", class: "escrow", label: "Kava savings module funds (savings module)" }),
    ]),
    // Kava EVM (evm.kava.io, chain 2222) is this same chain: eth_getBalance = bank ukava x 1e12 plus an akava fraction
    // (< 1e12 wei) held by x/evmutil that the LCD does not expose. Holders are listed by bank ukava: Mintscan parity is
    // exact, and EVM parity holds to within 1e-6 KAVA per address.
    lcdUrls: Object.freeze(["https://kava-api.polkachu.com", "https://kava-rest.publicnode.com", "https://rest.lavenderfive.com:443/kava"]),
    explorer: "https://mintscan.io/kava",
  }),
  cronos: Object.freeze({
    key: "cronos",
    name: "Cronos",
    vm: "cosmos",
    chainId: "cronosmainnet_25-1",
    asset: Object.freeze({ kind: "native", decimals: 18 }),
    symbol: "CRO",
    denom: "basecro",
    bech32Prefix: "crc",
    addressFormat: "hex",
    lcdUrls: Object.freeze(["https://cronos-rest.publicnode.com"]),
    explorer: "https://cronoscan.com",
  }),
});
