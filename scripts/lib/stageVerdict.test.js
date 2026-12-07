import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import yaml from "yaml";

/**
 * Guards the "Stage verdict" step of refresh-holders.yml.
 *
 * Non-fatal stages (continue-on-error) cannot fail the run on their own, so a
 * crashed stage would otherwise go unreported. The verdict step runs last and
 * records every listed stage that failed in the nightly status record
 * (scripts/nightly-status.js outcome), which "Publish nightly status" pushes. It
 * never fails the run (owner rule 2026-12-04). A new continue-on-error stage that
 * is not added to the verdict env would silently go unreported; these tests fail
 * instead.
 */
const WORKFLOW = path.resolve(process.cwd(), ".github/workflows/refresh-holders.yml");

// covered by the retry step (holders_retry), which is in the verdict
const EXEMPT = new Set(["holders_public"]);
// Store dual-write steps (ids start with store_) are continue-on-error on purpose and are NOT in the verdict: a store
// failure must never turn the run red. They report through the store summary and the store-publish job instead
// (scripts/lib/storeDualWrite.test.js pins that).
const isStoreStep = (id) => typeof id === "string" && id.startsWith("store_");

const readSteps = () => {
  const doc = yaml.parse(fs.readFileSync(WORKFLOW, "utf8"));
  return doc.jobs.refresh.steps;
};

describe("Stage verdict guard", () => {
  it("has a Stage verdict step", () => {
    const steps = readSteps();
    expect(steps.find((s) => s.name === "Stage verdict")).toBeDefined();
  });

  it("every continue-on-error step has an id", () => {
    const steps = readSteps();
    for (const step of steps.filter((s) => s["continue-on-error"] === true)) {
      expect(typeof step.id, `step "${step.name}" needs an id`).toBe("string");
    }
  });

  it("lists every continue-on-error stage in the verdict env", () => {
    const steps = readSteps();
    const verdict = steps.find((s) => s.name === "Stage verdict");
    const coeIds = steps
      .filter((s) => s["continue-on-error"] === true && !EXEMPT.has(s.id) && !isStoreStep(s.id))
      .map((s) => s.id);
    for (const id of coeIds) {
      expect(
        Object.values(verdict.env).some((v) => String(v).includes(`steps.${id}.outcome`)),
        `stage "${id}" is missing from the Stage verdict env`,
      ).toBe(true);
    }
  });

  it("runs with if: always()", () => {
    const verdict = readSteps().find((s) => s.name === "Stage verdict");
    expect(verdict.if).toBe("always()");
  });

  it("sits after the last continue-on-error step, before Publish nightly status and Notify on failure", () => {
    const steps = readSteps();
    const verdictIndex = steps.findIndex((s) => s.name === "Stage verdict");
    const publishIndex = steps.findIndex((s) => s.name === "Publish nightly status");
    const notifyIndex = steps.findIndex((s) => s.name === "Notify on failure");
    expect(notifyIndex).toBeGreaterThan(-1);
    const lastCoeIndex = steps.reduce(
      (last, s, i) => (s["continue-on-error"] === true ? i : last),
      -1,
    );
    expect(verdictIndex).toBeGreaterThan(lastCoeIndex);
    expect(publishIndex).toBeGreaterThan(verdictIndex);
    expect(notifyIndex).toBeGreaterThan(publishIndex);
  });

  it("records outcomes instead of failing the run", () => {
    const verdict = readSteps().find((s) => s.name === "Stage verdict");
    expect(verdict.run).toContain("scripts/nightly-status.js outcome");
    expect(verdict.run).not.toMatch(/\bexit 1\b/);
    // Every OUTCOME_* variable is read by a line of the STAGES table.
    for (const name of Object.keys(verdict.env)) expect(verdict.run, name).toContain(`|${name}|`);
  });

  it("Publish nightly status runs always()", () => {
    const publish = readSteps().find((s) => s.name === "Publish nightly status");
    expect(publish.if).toBe("always()");
    expect(publish.run).toContain("scripts/nightly-status.js publish");
  });

  it("a failed holders retry skips Stage 1 and its commit, and the half-written files are discarded before Stage 2", () => {
    const steps = readSteps();
    const retry = steps.find((s) => String(s.if ?? "").includes("steps.holders_public.outcome"));
    expect(retry.id).toBe("holders_retry");
    expect(retry.run).toContain("--skip-env HD_SKIP_SNAPSHOT");
    const gated = ["Generate holders lite snapshot", "Update holders history snapshot", "Reconcile supply breakdown", "Append today's treasury balances", "Check cross-feed consistency"];
    for (const name of gated) {
      const step = steps.find((s) => s.name === name);
      expect(step.if, name).toContain("env.HD_SKIP_SNAPSHOT != '1'");
      expect(step.if, name).toContain("steps.holders_retry.outcome != 'failure'");
    }
    // The commit gates inside its script, so deployTriggers still counts it as the unconditional daily publish.
    const commit = steps.find((s) => s.name === "Commit snapshot changes");
    expect(commit.if).toBeUndefined();
    expect(commit.run).toMatch(/HD_SKIP_SNAPSHOT" = "1" \] \|\| \[ "\$HOLDERS_RETRY" = "failure" \]/);
    expect(commit.env.HOLDERS_RETRY).toBe("${{ steps.holders_retry.outcome }}");
    // push-main.sh parked the commit instead of pushing it (soft mode): nothing reached main, so changed is false.
    expect(commit.run).toMatch(/HD_PUSH_PARKED=1[\s\S]*echo "changed=false"[\s\S]*echo "changed=true"/);
    const discard = steps.findIndex((s) => s.name === "Discard a skipped snapshot");
    const firstStage2 = steps.findIndex((s) => s.name === "Scan Solana flows");
    expect(discard).toBeGreaterThan(-1);
    expect(discard).toBeLessThan(firstStage2);
    // Only the snapshot's own outputs are put back: never the staking pulls or the staker balances.
    const run = steps[discard].run;
    expect(run).toContain("bash scripts/discard-paths.sh");
    expect(run).not.toMatch(/git checkout -- \.|git clean/);
    expect(run).toContain("public/data/holders-lite.json");
    expect(run).toContain("public/data/tel-holders-previous.json");
    // The sharded snapshot (tel-holders.d) is discarded whole, and missing tracked files are kept in the list.
    expect(run).toContain("public/data/tel-holders.d");
    expect(run).toContain("files --keep-missing");
    // A failing discard is recorded (never red) and sets the variable that gates Stage 2's commit.
    expect(run).toMatch(/^node scripts\/nightly-status\.js run --feed holders-snapshot .*--skip-env HD_SKIP_DOWNSTREAM -- bash -ec '/);
    expect(run).toMatch(/test -n "\$FILES"/);
    expect(steps.find((s) => s.name === "Commit downstream feeds").if).toContain("env.HD_SKIP_DOWNSTREAM != '1'");
    expect(run).not.toMatch(/funding-wallets|staker-balances|staking/);
  });

  it("the treasury guard refuses through the wrapper and tells the consistency checks", () => {
    const steps = readSteps();
    const treasury = steps.find((s) => s.name === "Append today's treasury balances");
    expect(treasury.run).toMatch(/nightly-status\.js run --feed treasury .*--skip-env HD_TREASURY_REFUSED -- node scripts\/append-treasury-history\.js/);
    const consistency = steps.find((s) => s.name === "Check cross-feed consistency");
    expect(steps.indexOf(consistency)).toBeGreaterThan(steps.indexOf(treasury));
  });
});
