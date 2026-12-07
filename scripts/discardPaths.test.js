// scripts/discard-paths.sh: put named files back to what the commit holds and delete named untracked
// ones, touching nothing else (the nightly's "discard a skipped snapshot" steps).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "discard-paths.sh");
let dir;
const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e" } });
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const read = (rel) => fs.readFileSync(path.join(dir, rel), "utf8");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "discard-paths-"));
  git("init", "-q", "-b", "main");
  git("config", "core.autocrlf", "false");
  put("public/data/holders-lite.json", "main\n");
  put("public/data/funding-wallets.json", "main\n");
  put("data/staker-balances-checkpoint.json", "main\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("discard-paths.sh", () => {
  it("restores a named tracked file, removes a named untracked one, and leaves every other change alone", () => {
    put("public/data/holders-lite.json", "half written\n");
    put("public/data/tel-holders-previous.json", "scratch\n");
    put("public/data/funding-wallets.json", "fresh staking pull\n");
    put("data/staker-balances-checkpoint.json", "fresh checkpoint\n");
    put("public/data/unrelated-new.json", "keep\n");
    const res = spawnSync("bash", [SCRIPT, "public/data/holders-lite.json", "public/data/tel-holders-previous.json"], { cwd: dir, encoding: "utf8" });
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(read("public/data/holders-lite.json")).toBe("main\n");
    expect(fs.existsSync(path.join(dir, "public/data/tel-holders-previous.json"))).toBe(false);
    expect(read("public/data/funding-wallets.json")).toBe("fresh staking pull\n");
    expect(read("data/staker-balances-checkpoint.json")).toBe("fresh checkpoint\n");
    expect(read("public/data/unrelated-new.json")).toBe("keep\n");
  });

  it("a shard directory (*.d) is restored and cleaned whole; a sibling file in its parent survives", () => {
    put("x/tel-holders.d/wallets-000.tsv", "main\n");
    put("x/funding-wallets.json", "main\n");
    git("add", "-A");
    git("commit", "-q", "-m", "shards");
    put("x/tel-holders.d/wallets-000.tsv", "half\n");
    put("x/tel-holders.d/wallets-001.tsv", "partial\n");
    put("x/funding-wallets.json", "fresh\n");
    const res = spawnSync("bash", [SCRIPT, "x", "x/tel-holders.d"], { cwd: dir, encoding: "utf8" });
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(read("x/tel-holders.d/wallets-000.tsv")).toBe("main\n");
    expect(fs.existsSync(path.join(dir, "x/tel-holders.d/wallets-001.tsv"))).toBe(false);
    expect(git("status", "--porcelain").trim()).toBe("M x/funding-wallets.json");
  });

  it("restores a tracked path the failed snapshot deleted, and skips a plain directory and an unknown path", () => {
    fs.rmSync(path.join(dir, "public/data/holders-lite.json"));
    put("public/data/funding-wallets.json", "fresh\n");
    const res = spawnSync("bash", [SCRIPT, "public/data", "public/data/holders-lite.json", "public/data/missing.json"], { cwd: dir, encoding: "utf8" });
    expect(res.status, res.stdout + res.stderr).toBe(0);
    expect(read("public/data/holders-lite.json")).toBe("main\n");
    expect(read("public/data/funding-wallets.json")).toBe("fresh\n");
  });
});
