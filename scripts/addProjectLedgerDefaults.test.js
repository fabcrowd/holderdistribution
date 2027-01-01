import { describe, expect, it } from "vitest";
import { LEDGER_SCAFFOLD_HISTORY_DAYS, ledgerScaffoldWindows } from "./add-project.js";

describe("scaffolded ledger history", () => {
  it("is 30 days, so a keyless first scan of a fast chain can finish", () => {
    expect(LEDGER_SCAFFOLD_HISTORY_DAYS).toBe(30);
  });
  it("offers only the windows the history covers", () => {
    expect(ledgerScaffoldWindows()).toEqual(["24h", "72h", "30d"]);
    expect(ledgerScaffoldWindows(90)).toEqual(["24h", "72h", "30d", "90d"]);
  });
});
