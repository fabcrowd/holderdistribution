import { expect, test } from "vitest";
import fs from "node:fs";

const tel = JSON.parse(fs.readFileSync(new URL("../../config/projects/tel.json", import.meta.url), "utf8"));
const allow = tel.treasury.allowVanished;

test("TEL treasury.allowVanished lists the emptied wallets, lowercase and unique", () => {
  // 0x17fcc1f3... Telcoin Holdings sell hub emptied 2026-11-30 (#227).
  // 0xf4bc288d... TAO Safe sent its last 46.2M TEL to internal wallets on 2026-12-08..10.
  for (const a of ["0x17fcc1f337fd68ff831017684798d08cbd424143", "0xf4bc288d616c4f57071a57f5a4050b5e516fe7e5"]) {
    expect(allow, a).toContain(a);
  }
  expect(new Set(allow).size).toBe(allow.length);
  for (const a of allow) expect(a).toBe(a.toLowerCase());
});
