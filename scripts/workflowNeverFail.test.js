// Owner rule 2026-12-04: "Runs should never fail, but if a certain feed doesn't update then it needs to be
// sent here with the rest pushed." Pins it across every workflow file:
//   - nothing pushes to a branch except through scripts/push-main.sh (one retrying push, one merge setup);
//   - in a scheduled workflow, every push is soft (PUSH_MAIN_SOFT=1 or inside store-guard.sh, which never
//     fails), every job that pushes data publishes its nightly status record with if: always(), and no
//     step fails the job on purpose (exit 1, process.exit(1), core.setFailed) outside the short allowlist.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const DIR = path.resolve(import.meta.dirname, "..", ".github", "workflows");
const workflows = fs.readdirSync(DIR).filter((f) => f.endsWith(".yml")).map((file) => ({ file, doc: parse(fs.readFileSync(path.join(DIR, file), "utf8")) }));
const scheduled = workflows.filter(({ doc }) => doc.on?.schedule);
const stepsOf = (job) => job.steps ?? [];
const runOf = (step) => String(step.run ?? "") + String(step.with?.script ?? "");

// Steps allowed to end a scheduled job red, with the reason. Each means no data can be published at all.
const ALLOWED_RED = {
  "refresh-holders.yml": {
    plan: ["List projects from config/projects.json"], // no project can be listed: nothing can run
  },
};

describe("never-fail workflows", () => {
  it("finds the scheduled workflows", () => {
    expect(scheduled.map((w) => w.file).sort()).toEqual(expect.arrayContaining(["refresh-holders.yml", "refresh-ledger.yml", "refresh-wallet-flows.yml", "pipeline-watchdog.yml", "detect-cex-candidates.yml", "sync-cex-wallets.yml"]));
  });

  for (const { file, doc } of workflows) {
    it(`${file}: pushes only through scripts/push-main.sh`, () => {
      for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
        for (const step of stepsOf(job)) {
          const lines = runOf(step).split("\n").filter((l) => !/^\s*#/.test(l));
          const raw = lines.filter((l) => /\bgit (push|pull)\b/.test(l));
          expect(raw, `${jobId} "${step.name}"`).toEqual([]);
        }
      }
    });
  }

  for (const { file, doc } of scheduled) {
    describe(file, () => {
      for (const [jobId, job] of Object.entries(doc.jobs ?? {})) {
        const steps = stepsOf(job);
        const pushes = steps.filter((s) => /push-main\.sh/.test(runOf(s)));
        const viaGuard = (s) => /store-guard\.sh run/.test(runOf(s));

        it(`${jobId}: every push is soft`, () => {
          for (const s of pushes) {
            if (viaGuard(s)) continue;
            expect(s.env?.PUSH_MAIN_SOFT, `"${s.name}" needs env PUSH_MAIN_SOFT: '1'`).toBe("1");
            expect(s.env?.PUSH_MAIN_FEED, `"${s.name}" needs env PUSH_MAIN_FEED`).toBeTruthy();
          }
        });

        if (pushes.some((s) => !viaGuard(s)) || steps.some((s) => /nightly-status\.js (run|record|outcome)/.test(runOf(s)))) {
          it(`${jobId}: publishes its nightly status record always()`, () => {
            const publish = steps.find((s) => /nightly-status\.js publish/.test(runOf(s)));
            expect(publish, "a Publish nightly status step").toBeDefined();
            expect(publish.if).toBe("always()");
            const last = steps.map((s, i) => [s, i]).filter(([s]) => !String(s.if ?? "").includes("failure()")).at(-1)[1];
            expect(steps.indexOf(publish), "publish is the last step (only failure() notifications after it)").toBe(last);
          });
        }

        it(`${jobId}: no step fails the job on purpose`, () => {
          const allowed = ALLOWED_RED[file]?.[jobId] ?? [];
          for (const s of steps) {
            if (allowed.includes(s.name)) continue;
            // A command wrapped in `nightly-status.js run` may exit 1: the wrapper records it and exits 0.
            if (/^\s*node scripts\/nightly-status\.js run /.test(String(s.run ?? ""))) continue;
            const text = runOf(s).split("\n").filter((l) => !/^\s*(#|\/\/)/.test(l)).join("\n");
            expect(text, `${jobId} "${s.name}"`).not.toMatch(/(^|[\s;&|{])exit 1\b|process\.exit\(1\)|core\.setFailed\(/);
          }
        });
      }
    });
  }

  describe("pipeline-watchdog.yml: the reader of the nightly status record", () => {
    const wd = workflows.find((w) => w.file === "pipeline-watchdog.yml").doc;
    const steps = stepsOf(wd.jobs.watchdog);
    const list = steps.find((s) => /git ls-remote --heads origin 'nightly-unpushed\/\*'/.test(runOf(s)));
    const issue = steps.find((s) => /nightly-problems-issue\.json/.test(runOf(s)) && s.uses?.startsWith("actions/github-script@"));

    it("lists the parked nightly-unpushed/* branches and files one issue from report --issue, always()", () => {
      expect(list, "a step listing nightly-unpushed/* branches").toBeDefined();
      expect(runOf(list)).toMatch(/nightly-status\.js report --issue .*--parked/);
      expect(issue, "a github-script step filing the issue").toBeDefined();
      expect(list.if).toBe("always()");
      // The issue step runs only when the report step wrote its file: no file must never read as a clean day.
      expect(issue.if).toBe(`always() && steps.${list.id}.outcome == 'success'`);
      for (const s of [list, issue]) expect(s["continue-on-error"]).toBe(true);
      expect(runOf(list)).toMatch(/nightly-problems-issue\.tmp[\s\S]*mv \/tmp\/nightly-problems-issue\.tmp \/tmp\/nightly-problems-issue\.json/);
      expect(steps.indexOf(list)).toBeLessThan(steps.indexOf(issue));
      const script = runOf(issue);
      expect(script).toMatch(/pipeline-stale/);
      expect(script).toMatch(/github\.paginate\(github\.rest\.issues\.listForRepo/);
      expect(script).toContain("issueAction");
      expect(script).toMatch(/state: "closed"/);
      expect(list.shell).toBe("bash");
      expect(script).toMatch(/issues\.createComment/);
      expect(script).toMatch(/issues\.create\(/);
    });

    it("the failed-snapshot discard names the shard dir and keeps missing tracked paths, never the staking outputs", () => {
      const discard = steps.find((s) => s.name === "Discard a failed holders self-heal");
      expect(discard.run).toContain("bash scripts/discard-paths.sh");
      expect(discard.run).toContain("files --keep-missing");
      expect(discard.run).toContain("public/data/tel-holders.d");
      // A failing discard is recorded (not red) and skips the watchdog commit, which would publish the half snapshot.
      expect(discard.run).toMatch(/^node scripts\/nightly-status\.js run --feed holders-snapshot .*--skip-env HD_SKIP_COMMIT -- bash -ec 'FILES=\$\(node scripts\/workflow-paths\.js files[^']*test -n "\$FILES"/);
      const commit = steps.find((s) => s.name === "Commit self-heal changes");
      expect(commit.if).toContain("env.HD_SKIP_COMMIT != '1'");
      expect(discard.run).not.toMatch(/funding-wallets|staker-balances|git checkout -- \./);
    });

    it("has issues: write, and the step's own crash is recorded before the status publishes", () => {
      expect(wd.permissions.issues).toBe("write");
      const crash = steps.find((s) => /Record watchdog step crashes/.test(s.name));
      expect(crash.env).toHaveProperty("OUTCOME_PROBLEMS_ISSUE", `\${{ steps.${issue.id}.outcome }}`);
      expect(steps.indexOf(issue)).toBeLessThan(steps.indexOf(crash));
    });
  });
});
