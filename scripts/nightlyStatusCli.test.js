// scripts/nightly-status.js run / outcome / record / report, as the workflow steps call them.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = path.resolve(import.meta.dirname, "nightly-status.js");
let tmp;
let env;
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: tmp, env, encoding: "utf8" });
const entries = () => (fs.existsSync(env.HD_STATUS_ENTRIES) ? fs.readFileSync(env.HD_STATUS_ENTRIES, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-cli-"));
  env = { PATH: process.env.PATH, HD_STATUS_ENTRIES: path.join(tmp, "e.ndjson"), GITHUB_ENV: path.join(tmp, "github-env") };
  fs.writeFileSync(env.GITHUB_ENV, "");
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("nightly-status.js", () => {
  it("run: a command that succeeds records nothing and passes its output through", () => {
    const r = cli("run", "--feed", "x", "--skip-env", "SKIP_X", "--", process.execPath, "-e", "console.log('fine')");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("fine");
    expect(entries()).toEqual([]);
    expect(fs.readFileSync(env.GITHUB_ENV, "utf8")).toBe("");
  });

  it("run: a failing command exits 0, records its error lines with the exit code and sets the skip variable", () => {
    const r = cli("run", "--feed", "tier-outflows", "--label", "Tier outflows", "--skip-env", "SKIP_T", "--", process.execPath, "-e", "console.log('scanning'); console.error('Error: RPC HTTP 499'); process.exit(3)");
    expect(r.status).toBe(0);
    expect(entries()).toEqual([{ feed: "tier-outflows", severity: "fail", label: "Tier outflows", message: "exit 3\nError: RPC HTTP 499" }]);
    expect(fs.readFileSync(env.GITHUB_ENV, "utf8")).toBe("SKIP_T=1\n");
  });

  it("run: a command that cannot start is recorded too", () => {
    expect(cli("run", "--feed", "x", "--", "/no/such/binary").status).toBe(0);
    expect(entries()[0].message).toMatch(/could not start/);
  });

  it("outcome: records failure and cancelled, ignores success and skipped", () => {
    for (const o of ["success", "skipped", "", "failure", "cancelled"]) expect(cli("outcome", "--feed", `f-${o || "none"}`, "--outcome", o, "--severity", "warn").status).toBe(0);
    expect(entries().map((e) => [e.feed, e.severity])).toEqual([["f-failure", "warn"], ["f-cancelled", "warn"]]);
  });

  it("report: prints the day's digest from a file", () => {
    const file = path.join(tmp, "day.ndjson");
    fs.writeFileSync(file, `${JSON.stringify({ schema: 1, recordedAt: "2026-12-05T02:00:00Z", workflow: "refresh-holders", job: "refresh", project: "tel", status: "fail", problems: [{ feed: "treasury", severity: "fail", label: "Treasury", message: "Refusing" }] })}\n`);
    const r = cli("report", "--file", file, "--problems");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("FAIL refresh-holders / refresh [tel]");
    expect(r.stdout).toContain("fail treasury: Treasury | Refusing");
  });

  it("report --issue: prints the issue JSON for problems and parked branches, nothing when all is well", () => {
    const file = path.join(tmp, "day.ndjson");
    const parkedFile = path.join(tmp, "parked.txt");
    const rec = { schema: 1, recordedAt: "2026-12-05T02:00:00Z", workflow: "refresh-holders", job: "refresh", project: "tel", status: "fail", problems: [{ feed: "treasury", severity: "fail", label: "Treasury", message: "Refusing" }] };
    fs.writeFileSync(file, `${JSON.stringify(rec)}\n`);
    fs.writeFileSync(parkedFile, "nightly-unpushed/5-1-refresh-holders-snapshot\n\n");
    const bad = cli("report", "--issue", "--file", file, "--parked", parkedFile, "--date", "2026-12-05");
    expect(bad.status).toBe(0);
    const issue = JSON.parse(bad.stdout);
    expect(issue.title).toBe("Nightly pipeline problems");
    expect(issue.body).toContain("fail treasury: Treasury | Refusing");
    expect(issue.body).toContain("nightly-unpushed/5-1-refresh-holders-snapshot");

    fs.writeFileSync(file, `${JSON.stringify({ ...rec, status: "ok", problems: [] })}\n`);
    fs.writeFileSync(parkedFile, "\n");
    const ok = cli("report", "--issue", "--file", file, "--parked", parkedFile);
    expect(ok.status).toBe(0);
    expect(ok.stdout.trim()).toBe("");
    expect(cli("report", "--issue", "--file", path.join(tmp, "missing.ndjson")).stdout.trim()).toBe("");
  });

  it("report --issue: reads yesterday's and today's day files; a later ok line supersedes yesterday's failure", () => {
    const dir = path.join(tmp, "data/nightly-status");
    fs.mkdirSync(dir, { recursive: true });
    const line = (r) => `${JSON.stringify({ schema: 1, workflow: "refresh-wallet-flows", job: "flows", project: "tel", problems: [], ...r })}\n`;
    fs.writeFileSync(path.join(dir, "2026-12-04.ndjson"), line({ recordedAt: "2026-12-04T13:41:00Z", status: "fail", problems: [{ feed: "wf", severity: "fail", label: "Wallet flows", message: "boom" }] }));
    const yesterdayOnly = cli("report", "--issue", "--date", "2026-12-05");
    expect(JSON.parse(yesterdayOnly.stdout).body).toContain("fail wf: Wallet flows | boom");
    fs.writeFileSync(path.join(dir, "2026-12-05.ndjson"), line({ recordedAt: "2026-12-05T13:41:00Z", status: "ok" }));
    expect(cli("report", "--issue", "--date", "2026-12-05").stdout.trim()).toBe("");
  });

  it("an unknown subcommand exits 2", () => {
    expect(cli("nope").status).toBe(2);
  });
});
