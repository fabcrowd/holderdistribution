/**
 * CLI runs of the two consumers of lib/exchangeSet.js that need no RPC: recompute-history-from-git.js
 * (`--only cex` and the full recompute) and pull-cex-wallets.js, on a temp repo with dated snapshots.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

const repo = path.resolve(import.meta.dirname, "..", "..");
const SLUG = "demo";
const DIR = `public/data/${SLUG}`;
const EXCHANGE = `0x${"1".repeat(40)}`;
const CUSTODY = `0x${"2".repeat(40)}`;
const RETAIL = `0x${"3".repeat(40)}`;
/** Same label as EXCHANGE, funded on every day, put on the list only after the last row was written. */
const LATE = `0x${"4".repeat(40)}`;
const HISTORY = `${DIR}/holders-history.json`;
const CEX = `${DIR}/cex-balance-history.json`;
const temps = [];

afterEach(() => {
  while (temps.length) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

const write = (root, rel, doc) => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), `${JSON.stringify(doc, null, 2)}\n`);
};
const text = (root, rel) => fs.readFileSync(path.join(root, rel), "utf8");
const read = (root, rel) => JSON.parse(text(root, rel));

const snapshot = (date) => ({
  asOf: { date, blocks: { ethereum: 1 }, settled: true },
  chains: { ethereum: {} },
  wallets: [
    [EXCHANGE, 1000],
    [CUSTODY, 500],
    [RETAIL, 10],
    [LATE, 200],
  ].map(([address, balance]) => ({ address, ethereum_balance: balance, total_telcoin_balance: balance })),
});

/** The exchange list; the custody wallet joins it on the third day. */
const list = (root, custodyLabel, { custody = true, late = false } = {}) =>
  write(root, "config/cex.json", {
    wallets: [
      { address: EXCHANGE, label: "Venue" },
      ...(custody ? [{ address: CUSTODY, label: custodyLabel }] : []),
      ...(late ? [{ address: LATE, label: "Venue" }] : []),
    ],
  });

/** Commits a snapshot of `date` the day after, as the nightly does, with the list of that day. */
const commitSnapshot = (root, date, custodyLabel) => {
  list(root, custodyLabel, { custody: date >= "2026-03-03" });
  write(root, `${DIR}/tel-holders.json`, snapshot(date));
  const at = new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString();
  const env = { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
  execFileSync("git", ["add", "-A"], { cwd: root, env });
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", date], { cwd: root, env });
};

/** The exchange row as the pipeline wrote it on `date`: the custody wallet counted from the third day on. */
const cexRow = (date, custody, custodyLabel = "Custodian") => ({
  date,
  exchanges: custody && custodyLabel === "Venue" ? { Venue: 1500 } : { Venue: 1000, ...(custody ? { [custodyLabel]: 500 } : {}) },
  total: custody ? 1500 : 1000,
});
const historyRow = (date, cexBalance) => ({
  date,
  generatedAt: `${date}T01:00:00Z`,
  combined: { holderCount: 3, totalBalance: 10, cexBalance, totalHeld: 10 + cexBalance + 7, dexLiquidity: 7, stakingBalance: 4 },
  chains: { ethereum: { totalBalance: 10 } },
  newHolders: 1,
});

const DATES = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"];

/** `snapshots` = dates that have a committed snapshot; `label` = the custody wallet's exclusion category. */
const fixture = ({ snapshots = DATES, label = "escrow", custodyLabel = "Custodian" } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hd-exchange-set-"));
  temps.push(root);
  write(root, "config/projects.json", { projects: [{ slug: SLUG, name: "Demo", ticker: "DMO", default: true }] });
  write(root, `config/projects/${SLUG}.json`, {
    slug: SLUG,
    name: "Demo",
    ticker: "DMO",
    supply: { target: 2000 },
    chains: [{ key: "ethereum", name: "Ethereum", chainId: 1, origin: true, fromBlock: 1, explorer: "https://etherscan.io",
      tokens: [{ generation: "v1", address: `0x${"a".repeat(40)}`, decimals: 18, deployBlock: 1 }] }],
    classification: { cexWallets: "config/cex.json", exclusions: "config/exclusions.json" },
  });
  write(root, "config/exclusions.json", { addresses: [], labels: { [CUSTODY]: { category: label, name: "Custody" } } });
  execFileSync("git", ["init", "-q"], { cwd: root });
  for (const [k, v] of [["user.email", "t@example.com"], ["user.name", "t"], ["core.autocrlf", "false"]]) {
    execFileSync("git", ["config", k, v], { cwd: root });
  }
  for (const date of snapshots) commitSnapshot(root, date, custodyLabel);
  list(root, custodyLabel, { late: true });
  // 03-04 has no cex row of its own: its history row follows 03-03.
  write(root, CEX, {
    generatedAt: "2026-03-06T00:00:00Z",
    entries: [cexRow(DATES[0]), cexRow(DATES[1]), cexRow(DATES[2], true, custodyLabel), cexRow(DATES[4], true, custodyLabel)],
  });
  write(root, HISTORY, { generatedAt: "2026-03-06T00:00:00Z", entries: DATES.map((d, i) => historyRow(d, i < 2 ? 1000 : 1500)) });
  return root;
};

const run = (root, script, ...args) => {
  const r = spawnSync(process.execPath, [path.join(repo, "scripts", script), "--project", SLUG, ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, HD_PROJECT: "" },
  });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
};
const recompute = (root, ...args) => run(root, "recompute-history-from-git.js", ...args);

describe("recompute-history-from-git --only cex", { timeout: 120_000 }, () => {
  it("takes out only the removed wallet; earlier rows and every other field stay byte-identical", () => {
    const root = fixture();
    const before = { history: read(root, HISTORY), cex: read(root, CEX) };
    const { status, out } = recompute(root, "--only", "cex");
    expect(out).toContain("First row that counted a removed exchange wallet: 2026-03-03");
    expect(status).toBe(0);

    const cex = read(root, CEX);
    // The Custodian entry is gone and the later-listed Venue wallet (200) was added to no row.
    expect(text(root, CEX)).toBe(
      `${JSON.stringify({ generatedAt: cex.generatedAt, entries: [cexRow(DATES[0]), cexRow(DATES[1]), cexRow(DATES[2]), cexRow(DATES[4])] }, null, 2)}\n`,
    );
    const history = read(root, HISTORY);
    const expected = structuredClone(before.history);
    for (const entry of expected.entries.slice(2)) {
      entry.combined.cexBalance = 1000;
      entry.combined.totalHeld -= 500;
    }
    expected.generatedAt = history.generatedAt;
    expect(text(root, HISTORY)).toBe(`${JSON.stringify(expected, null, 2)}\n`);
    expect(out).toContain("2026-03-04 (cex row 2026-03-03)");
    expect(fs.existsSync(path.join(root, DIR, "holders-ever-checkpoint.json"))).toBe(false);
  });

  it("subtracts from a label it shares with an exchange wallet, once however often it runs", () => {
    const root = fixture({ custodyLabel: "Venue" });
    expect(recompute(root, "--only", "cex").status).toBe(0);
    expect(read(root, CEX).entries).toEqual([cexRow(DATES[0]), cexRow(DATES[1]), cexRow(DATES[2]), cexRow(DATES[4])]);
    const once = [text(root, HISTORY), text(root, CEX)];
    const { status, out } = recompute(root, "--only", "cex");
    expect(out).toContain("First row that counted a removed exchange wallet: none.");
    expect(status).toBe(0);
    expect([text(root, HISTORY), text(root, CEX)]).toEqual(once);
  });

  it("leaves a history row already written without the wallet, with no cex row of its own", () => {
    const root = fixture();
    const doc = read(root, HISTORY);
    doc.entries.push(historyRow("2026-03-06", 1000));
    write(root, HISTORY, doc);
    const { status, out } = recompute(root, "--only", "cex");
    expect(status).toBe(0);
    expect(out).toContain("their value is not the cex row's old total: 2026-03-06 (1000, cex row 2026-03-05)");
    expect(read(root, HISTORY).entries.at(-1)).toEqual(historyRow("2026-03-06", 1000));
    const once = [text(root, HISTORY), text(root, CEX)];
    expect(recompute(root, "--only", "cex").status).toBe(0);
    expect([text(root, HISTORY), text(root, CEX)]).toEqual(once);
  });

  it("moves a history row gap-filled from a later counted day than the one it follows", () => {
    const root = fixture();
    const cex = read(root, CEX);
    cex.entries[3] = { date: DATES[4], exchanges: { Venue: 1100, Custodian: 500 }, total: 1600 };
    write(root, CEX, cex);
    const history = read(root, HISTORY);
    history.entries[3] = historyRow(DATES[3], 1600);
    history.entries[4] = historyRow(DATES[4], 1600);
    write(root, HISTORY, history);
    expect(recompute(root, "--only", "cex").status).toBe(0);
    expect(read(root, HISTORY).entries.slice(2)).toEqual([historyRow(DATES[2], 1000), historyRow(DATES[3], 1100), historyRow(DATES[4], 1100)]);
  });

  it.each([
    ["counted rows before the first snapshot", DATES.slice(3), "2026-03-03"],
    ["no snapshot at all", [], "2026-03-03, 2026-03-05"],
  ])("%s: exits non-zero and writes nothing", (_name, snapshots, dates) => {
    const root = fixture({ snapshots });
    // git log needs one commit; this one holds no snapshot.
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "start"], { cwd: root });
    const before = [text(root, HISTORY), text(root, CEX)];
    const { status, out } = recompute(root, "--only", "cex");
    expect(out).toContain(`Cannot restate: ${dates} has an entry for a removed wallet's exchange`);
    expect(out).toContain("Not checked (no readable snapshot of that day is committed)");
    expect(status).toBe(1);
    expect([text(root, HISTORY), text(root, CEX)]).toEqual(before);
  });

  it("--dry-run prints the per-month summary and writes nothing", () => {
    const root = fixture();
    const before = [text(root, HISTORY), text(root, CEX)];
    const { status, out } = recompute(root, "--only=cex", "--dry-run");
    expect(out).toContain("2026-03: 2/4 changed; 2026-03-05: 1,500 -> 1,000 (-500)");
    expect(out).toContain("--dry-run: nothing written.");
    expect(status).toBe(0);
    expect([text(root, HISTORY), text(root, CEX)]).toEqual(before);
  });

  it("a project with no overlap keeps identical files", () => {
    const root = fixture({ label: "cex" });
    const before = [text(root, HISTORY), text(root, CEX)];
    const { status, out } = recompute(root, "--only", "cex");
    expect(out).toContain("nothing to restate");
    expect(status).toBe(0);
    expect([text(root, HISTORY), text(root, CEX)]).toEqual(before);
  });

  it("lists rows before the first counted one that have no snapshot and leaves them", () => {
    const root = fixture({ snapshots: DATES.slice(1) });
    const { status, out } = recompute(root, "--only", "cex");
    expect(out).toContain("cex-balance-history rows left as they are: 2026-03-01");
    expect(out).toContain("holders-history rows left as they are: 2026-03-01");
    expect(status).toBe(0);
  });

  it("a counted row with no snapshot exits non-zero and writes nothing", () => {
    const root = fixture({ snapshots: DATES.slice(0, 4) });
    const before = [text(root, HISTORY), text(root, CEX)];
    const { status, out } = recompute(root, "--only", "cex");
    expect(out).toContain("Cannot restate: 2026-03-05 has an entry");
    expect(status).toBe(1);
    expect([text(root, HISTORY), text(root, CEX)]).toEqual(before);
  });

  it("refuses another --only value", () => {
    const { status, out } = recompute(fixture({ snapshots: [] }), "--only", "holders");
    expect(out).toContain('--only takes "cex"');
    expect(status).toBe(1);
  });
});

describe("pull-cex-wallets", { timeout: 120_000 }, () => {
  it("counts the effective set in the balances and serves the whole list", () => {
    const root = fixture({ snapshots: [] });
    write(root, `${DIR}/tel-holders.json`, snapshot("2026-03-06"));
    const { status, out } = run(root, "pull-cex-wallets.js");
    expect(out).toContain("not counted as exchanges");
    expect(status).toBe(0);
    expect(read(root, `${DIR}/cex-wallets.json`).wallets.map((w) => w.address)).toEqual([EXCHANGE, CUSTODY, LATE]);
    expect(read(root, `${DIR}/cex-flows.json`).overall.currentBalance).toBe(1200);
    expect(read(root, CEX).entries.at(-1)).toEqual({ date: "2026-03-06", exchanges: { Venue: 1200 }, total: 1200 });
  });
});
