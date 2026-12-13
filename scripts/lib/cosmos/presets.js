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
