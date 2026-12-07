import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildRecord, buildProblemsIssue, issueAction, problemsMarker, dedupeProblems, extractMessage, formatReport, latestRecords, parseRecords, redact, summaryMarkdown, workflowId, writeRecord } from "./nightlyStatus.js";

let tmp;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nightly-status-")); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("redact", () => {
  it("keeps only scheme and host of a URL (keys sit in paths and queries)", () => {
    expect(redact("rpc https://eth-mainnet.g.alchemy.com/v2/abcDEF123 failed", {})).toBe("rpc https://eth-mainnet.g.alchemy.com/… failed");
    expect(redact("https://mainnet.helius-rpc.com/?api-key=zzz", {})).toBe("https://mainnet.helius-rpc.com/…");
    expect(redact("wss://user:pw@node.example/ws", {})).toBe("wss://node.example/…");
  });
  it("replaces the value of every secret-named env variable", () => {
    expect(redact("pass is hunter2hunter2 ok", { ENV_PASSPHRASE: "hunter2hunter2" })).toBe("pass is *** ok");
    expect(redact("short ab stays", { SOME_KEY: "ab" })).toBe("short ab stays");
  });
});

describe("extractMessage", () => {
  it("prefers the lines that say why, without ANSI codes, timestamps or stack frames", () => {
    const lines = ["\u001b[2mloading\u001b[0m", "2026-12-04T21:19:26.9Z 1 labelled wallet(s) absent from today's snapshot. Refusing to write.", "    at main (x.js:1:1)", ""];
    expect(extractMessage(lines)).toBe("1 labelled wallet(s) absent from today's snapshot. Refusing to write.");
  });
  it("falls back to the last lines printed", () => {
    expect(extractMessage(["a", "b", "c"], { max: 2 })).toBe("b\nc");
  });
});

describe("records", () => {
  const env = { GITHUB_RUN_ID: "47512686648", GITHUB_RUN_ATTEMPT: "1", GITHUB_EVENT_NAME: "schedule", GITHUB_REPOSITORY: "fabcrowd/holderdistribution", GITHUB_SERVER_URL: "https://github.com", GITHUB_WORKFLOW: "Refresh developer-wallet ledger (gated)", GITHUB_WORKFLOW_REF: "fabcrowd/holderdistribution/.github/workflows/refresh-ledger.yml@refs/heads/main", GITHUB_JOB: "ledger" };

  it("one problem per feed: the message from the wrapper wins over the outcome-only entry", () => {
    const p = dedupeProblems([
      { feed: "treasury", severity: "fail", label: "T", message: "Refusing to write" },
      { feed: "treasury", severity: "fail", label: "T", message: "step ended failure" },
      { feed: "rpc-usage", severity: "warn", label: "U", message: "" },
    ]);
    expect(p).toEqual([{ feed: "treasury", severity: "fail", label: "T", message: "Refusing to write" }, { feed: "rpc-usage", severity: "warn", label: "U", message: "" }]);
  });

  it("builds the job line from the GitHub env", () => {
    const r = buildRecord({ entries: [], project: "hedera", env, now: new Date("2026-12-05T11:48:40.123Z") });
    expect(r).toEqual({
      schema: 1, recordedAt: "2026-12-05T11:48:40Z", workflow: "refresh-ledger", workflowName: "Refresh developer-wallet ledger (gated)", job: "ledger", project: "hedera",
      runId: 47512686648, runAttempt: 1, event: "schedule", runUrl: "https://github.com/fabcrowd/holderdistribution/actions/runs/47512686648", status: "ok", problems: [],
    });
    expect(workflowId(env)).toBe("refresh-ledger");
  });

  it("status is the worst severity", () => {
    expect(buildRecord({ entries: [{ feed: "a", severity: "warn" }], env: {} }).status).toBe("warn");
    expect(buildRecord({ entries: [{ feed: "a", severity: "warn" }, { feed: "b", severity: "fail" }], env: {} }).status).toBe("fail");
  });

  it("appends to the UTC day's file and prunes day files older than the retention", () => {
    const dir = path.join(tmp, "data/nightly-status");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "2026-09-01.ndjson"), "{}\n");
    fs.writeFileSync(path.join(dir, "2026-11-30.ndjson"), "{}\n");
    const a = buildRecord({ entries: [], env, now: new Date("2026-12-05T01:00:00Z") });
    const b = buildRecord({ entries: [{ feed: "x", severity: "fail", label: "X", message: "m" }], env, now: new Date("2026-12-05T02:00:00Z") });
    const { file, removed } = writeRecord(dir, a);
    writeRecord(dir, b);
    expect(path.basename(file)).toBe("2026-12-05.ndjson");
    expect(removed).toEqual(["2026-09-01.ndjson"]);
    expect(fs.readdirSync(dir).sort()).toEqual(["2026-11-30.ndjson", "2026-12-05.ndjson"]);
    const recs = parseRecords(fs.readFileSync(file, "utf8"));
    expect(recs.map((r) => r.status)).toEqual(["ok", "fail"]);
  });

  it("the report keeps the latest line per job, so a recovered re-run supersedes the failure", () => {
    const fail = { ...buildRecord({ entries: [{ feed: "ledger-commit", severity: "fail", label: "Ledger commit", message: "conflict" }], project: "hedera", env, now: new Date("2026-12-05T11:48:00Z") }) };
    const ok = { ...buildRecord({ entries: [], project: "hedera", env: { ...env, GITHUB_RUN_ID: "47545867420" }, now: new Date("2026-12-05T15:00:00Z") }) };
    const other = buildRecord({ entries: [{ feed: "treasury", severity: "fail", label: "Treasury", message: "Refusing" }], workflow: "refresh-holders", job: "refresh", project: "tel", env: {}, now: new Date("2026-12-05T02:00:00Z") });
    const text = formatReport([fail, other, ok]);
    expect(text).toContain("FAIL refresh-holders / refresh [tel]");
    expect(text).toContain("fail treasury: Treasury | Refusing");
    expect(text).toContain("OK   refresh-ledger / ledger [hedera]");
    expect(text).not.toContain("conflict");
    expect(text).toContain("2 job(s) recorded, 1 with problems.");
    expect(formatReport([ok], { onlyProblems: true })).toBe("1 job(s) recorded, 0 with problems.");
  });

  it("job summary names each problem", () => {
    const r = buildRecord({ entries: [{ feed: "treasury", severity: "fail", label: "Treasury refused", message: "Refusing" }], workflow: "refresh-holders", job: "refresh", project: "tel", env: {} });
    expect(summaryMarkdown(r)).toContain("**fail** `treasury`: Treasury refused");
  });

  describe("buildProblemsIssue", () => {
    const failRec = buildRecord({ entries: [{ feed: "treasury", severity: "fail", label: "Treasury refused", message: "Refusing" }], workflow: "refresh-holders", job: "refresh", project: "tel", env: {}, now: new Date("2026-12-05T02:00:00Z") });
    const okRec = buildRecord({ entries: [], workflow: "refresh-ledger", job: "ledger", project: "hedera", env: {}, now: new Date("2026-12-05T03:00:00Z") });

    it("latestRecords keeps the newest line per workflow, job and project", () => {
      const rerun = { ...failRec, status: "ok", problems: [], recordedAt: "2026-12-05T05:00:00Z" };
      expect(latestRecords([failRec, okRec, rerun]).map((r) => r.status)).toEqual(["ok", "ok"]);
      expect(latestRecords([failRec, rerun])).toHaveLength(1);
    });

    it("reports nothing when every job is ok and no night is parked", () => {
      expect(buildProblemsIssue({ records: [okRec], parked: [], date: "2026-12-05" })).toBeNull();
    });

    it("names the failed feeds of the latest lines and the parked branches", () => {
      const issue = buildProblemsIssue({ records: [failRec, okRec], parked: ["nightly-unpushed/9-1-refresh-holders-snapshot"], date: "2026-12-05", runUrl: "https://example.test/run/1" });
      expect(issue.title).toBe("Nightly pipeline problems");
      expect(issue.body).toContain("FAIL refresh-holders / refresh [tel]");
      expect(issue.body).toContain("fail treasury: Treasury refused | Refusing");
      expect(issue.body).not.toContain("refresh-ledger");
      expect(issue.body).toContain("`nightly-unpushed/9-1-refresh-holders-snapshot`");
      expect(issue.body).toContain("https://example.test/run/1");
    });

    it("a parked branch alone is a problem", () => {
      const issue = buildProblemsIssue({ records: [], parked: ["nightly-unpushed/1-1-a-b"], date: "2026-12-05" });
      expect(issue.body).toContain("Parked, unpushed nights");
      expect(issue.body).not.toContain("Recorded problems");
    });
  });

  describe("issueAction (one issue, no spam)", () => {
    const issue = { title: "Nightly pipeline problems", body: "Header A\n\nRecorded problems: x", content: "Recorded problems: x" };
    const marked = (i) => `${i.body}\n\n${problemsMarker(i.content)}`;

    it("the marker ignores the date and run URL, and follows the problem content", () => {
      const fail = buildRecord({ entries: [{ feed: "t", severity: "fail", label: "T", message: "m" }], workflow: "w", job: "j", env: {}, now: new Date("2026-12-05T02:00:00Z") });
      const a = buildProblemsIssue({ records: [fail], parked: ["nightly-unpushed/1-1-a-b"], date: "2026-12-05", runUrl: "https://example.test/run/1" });
      const b = buildProblemsIssue({ records: [fail], parked: ["nightly-unpushed/1-1-a-b"], date: "2026-12-06", runUrl: "https://example.test/run/2" });
      expect(a.body).not.toBe(b.body);
      expect(problemsMarker(a.content)).toBe(problemsMarker(b.content));
      const other = buildProblemsIssue({ records: [fail], parked: [], date: "2026-12-05" });
      expect(problemsMarker(other.content)).not.toBe(problemsMarker(a.content));
      expect(a.body).toContain("two UTC days");
    });

    it("does nothing when clean and no issue is open", () => {
      expect(issueAction({ issue: null, open: null })).toEqual({ kind: "none" });
    });

    it("creates the issue, body carrying the hash marker", () => {
      const a = issueAction({ issue, open: null });
      expect(a.kind).toBe("create");
      expect(a.body).toContain(problemsMarker(issue.content));
    });

    it("comments only when the content changed, looking past a human comment to the newest marker", () => {
      const open = { number: 7, bodies: [marked(issue), "thanks, looking into it"] };
      expect(issueAction({ issue, open })).toEqual({ kind: "none" });
      const changed = issueAction({ issue: { ...issue, body: "Header B\n\nRecorded problems: y", content: "Recorded problems: y" }, open });
      expect(changed.kind).toBe("comment");
      expect(changed.body).toContain("Recorded problems: y");
      // The newest marked comment wins: an older matching one does not hide a change back.
      const flipped = { number: 7, bodies: [marked(issue), marked({ ...issue, content: "z", body: "z" })] };
      expect(issueAction({ issue, open: flipped }).kind).toBe("comment");
    });

    it("comments and closes an open issue once the report is clean", () => {
      expect(issueAction({ issue: null, open: { number: 7, bodies: [marked(issue)] } })).toMatchObject({ kind: "close", number: 7 });
    });
  });
});
