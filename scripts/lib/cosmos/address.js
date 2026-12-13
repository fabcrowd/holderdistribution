/**
 * Cosmos address rules. A holder row is stored in one of two formats, chosen per chain (`addressFormat`):
 *   "bech32" (default)  the chain's own text, lowercase, checksum verified (Cronos POS: cro1...)
 *   "hex"               a 20-byte account is stored as 0x lowercase hex, the form EVM explorers and eth_getBalance
 *                       use (Cronos EVM: crc1... on the Cosmos side, 0x... everywhere users look).
 * Under "hex" an account whose bytes are not 20 long (a 32-byte module or interchain account) has no 0x form and
 * stays bech32, so no row is ever dropped or mangled.
 */
import { createHash } from "node:crypto";
import { decodeBech32, encodeBech32 } from "./bech32.js";

export const ADDRESS_FORMATS = Object.freeze(["bech32", "hex"]);
const EVM_BYTES = 20;
const HEX_RE = /^0x[0-9a-fA-F]{40}$/;

const toHex = (bytes) => `0x${Buffer.from(bytes).toString("hex")}`;

/** Canonical stored form of `text` under `format`, or null when it is not a valid address of this chain. */
export function normalizeCosmosAddress(text, { format = "bech32", hrp = null } = {}) {
  if (typeof text !== "string") return null;
  const s = text.trim();
  if (HEX_RE.test(s)) {
    if (format !== "hex") return null;
    return s.toLowerCase();
  }
  const decoded = decodeBech32(s);
  if (!decoded) return null;
  if (hrp && decoded.hrp !== hrp) return null;
  if (format === "hex" && decoded.bytes.length === EVM_BYTES) return toHex(decoded.bytes);
  return s.toLowerCase();
}

export const isCosmosAddress = (text, options) => normalizeCosmosAddress(text, options) !== null;

/**
 * Address of a Cosmos SDK module account: the first 20 bytes of sha256(moduleName). The staking pools
 * (bonded_tokens_pool, not_bonded_tokens_pool) hold every delegated coin as an ordinary bank balance.
 */
export function moduleAccountAddress(name, { format = "bech32", hrp = null } = {}) {
  const bytes = createHash("sha256").update(name).digest().subarray(0, EVM_BYTES);
  if (format === "hex") return toHex(bytes);
  if (!hrp) throw new Error(`moduleAccountAddress(${name}): a bech32 chain needs its bech32Prefix`);
  return encodeBech32(hrp, bytes);
}
