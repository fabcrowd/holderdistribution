/**
 * Nightly run records: what each scheduled job did, and which feeds it could not update.
 *
 * The scheduled workflows never end red for a single feed (owner rule 2026-12-04: "runs should
 * never fail, but if a certain feed doesn't update then it needs to be sent here with the rest
 * pushed"). Instead every job writes ONE JSON line to data/nightly-status/<YYYY-MM-DD>.ndjson
 * (UTC day the line was written) when it ends, and a reader (scripts/nightly-status.js report,
 * or a routine reading the raw file from GitHub) relays the problems.
 *
 * During the job, steps add entries to a run-local scratch file (entriesPath()):
 *   - `nightly-status.js run --feed <id> -- <cmd>` runs a step's command, and when it exits
 *     non-zero records the feed with the command's own refusal/error lines, then exits 0;
 *   - `nightly-status.js outcome --feed <id> --outcome <steps.x.outcome>` records a step that
 *     failed without the wrapper (a timeout kill, a crash before it started);
 *   - `push-main.sh` (PUSH_MAIN_SOFT=1) records a push it gave up on.
 * `nightly-status.js publish` folds them into the job's line and pushes it.
 *
 * Line format (schema 1), one per job run:
 *   { schema, recordedAt, workflow, workflowName, job, project, runId, runAttempt, event, runUrl,
 *     status: "ok" | "warn" | "fail",
 *     problems: [{ feed, severity: "fail" | "warn", label, message, step? }] }
 * "fail" = a feed did not update this run (or its data failed a check); "warn" = the feeds
 * updated but something around them broke (usage summary, status writer).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SCHEMA = 1;
export const STATUS_DIR = "data/nightly-status";
export const KEEP_DAYS = 60;
const MAX_MESSAGE = 1200;

/** Run-local scratch file the steps of one job append to. */
export function entriesPath(env = process.env) {
  if (env.HD_STATUS_ENTRIES) return env.HD_STATUS_ENTRIES;
  return path.join(env.RUNNER_TEMP || os.tmpdir(), "hd-nightly-status", "entries.ndjson");
}

const SECRET_NAME = /(KEY|TOKEN|SECRET|PASS|PASSWORD|PASSPHRASE|RPC|AUTH|CREDENTIAL)/i;

/**
 * Strips anything secret-looking before a message is committed (GitHub masks secrets in logs,
 * not in files): URLs keep only scheme and host (keys sit in Alchemy paths and Helius queries),
 * and the value of every secret-named environment variable is replaced.
 */
export function redact(text, env = process.env) {
  let out = String(text ?? "");
  const values = Object.entries(env)
    .filter(([k, v]) => SECRET_NAME.test(k) && typeof v === "string" && v.length >= 8)
    .map(([, v]) => v)
    .sort((a, b) => b.length - a.length);
  for (const v of values) out = out.split(v).join("***");
  out = out.replace(/\b(https?|wss?):\/\/([^\s/"'?#]+)[^\s"']*/gi, (_m, scheme, host) => `${scheme}://${host.replace(/^[^@]*@/, "")}/…`);
  return out;
}

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;
const SIGNAL = /(refus|error|fail|cannot|could not|can't|absent|missing|exceed|vanish|invalid|disagree|stale|denied|timed? ?out|abort)/i;

/** The lines that explain a failure: the last few that say why, else the last few printed. */
export function extractMessage(lines, { max = 6 } = {}) {
  const clean = (lines ?? []).map((l) => String(l).replace(ANSI, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s*/, "").trimEnd()).filter((l) => l.trim() !== "" && !/^\s*at\s/.test(l));
  const telling = clean.filter((l) => SIGNAL.test(l));
  const pick = (telling.length ? telling : clean).slice(-max);
  return pick.join("\n");
}

const trimMessage = (m) => {
  const s = String(m ?? "").trim();
  return s.length > MAX_MESSAGE ? `${s.slice(0, MAX_MESSAGE - 1)}…` : s;
};

export function readEntries(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
}

export function appendEntry(file, entry, env = process.env) {
  const e = {
    feed: String(entry.feed),
    severity: entry.severity === "warn" ? "warn" : "fail",
    label: entry.label ? redact(entry.label, env) : String(entry.feed),
    message: trimMessage(redact(entry.message ?? "", env)),
    ...(entry.step ? { step: String(entry.step) } : {}),
  };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(e)}\n`);
  return e;
}

/** One problem per feed: the first entry that carries a message wins, else the first one. */
export function dedupeProblems(entries) {
  const byFeed = new Map();
  for (const e of entries) {
    const prev = byFeed.get(e.feed);
    if (!prev) byFeed.set(e.feed, { ...e });
    else {
      if (!prev.message && e.message) prev.message = e.message;
      if (e.severity === "fail") prev.severity = "fail";
    }
  }
  return [...byFeed.values()];
}

export function workflowId(env = process.env) {
  // GITHUB_WORKFLOW_REF: owner/repo/.github/workflows/<file>.yml@refs/heads/main
  const m = /\/([^/@]+)\.ya?ml@/.exec(env.GITHUB_WORKFLOW_REF ?? "");
  return m ? m[1] : null;
}

export function buildRecord({ entries, workflow, job, project = null, env = process.env, now = new Date() }) {
  const problems = dedupeProblems(entries);
  const status = problems.some((p) => p.severity === "fail") ? "fail" : problems.length ? "warn" : "ok";
  const runId = env.GITHUB_RUN_ID ? Number(env.GITHUB_RUN_ID) : null;
  return {
    schema: SCHEMA,
    recordedAt: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    workflow: workflow ?? workflowId(env),
    workflowName: env.GITHUB_WORKFLOW ?? null,
    job: job ?? env.GITHUB_JOB ?? null,
    project: project || null,
    runId,
    runAttempt: env.GITHUB_RUN_ATTEMPT ? Number(env.GITHUB_RUN_ATTEMPT) : null,
    event: env.GITHUB_EVENT_NAME ?? null,
    runUrl: runId && env.GITHUB_REPOSITORY ? `${env.GITHUB_SERVER_URL ?? "https://github.com"}/${env.GITHUB_REPOSITORY}/actions/runs/${runId}` : null,
    status,
    problems,
  };
}

export const dayOf = (iso) => String(iso).slice(0, 10);
export const dayFile = (dir, iso) => path.join(dir, `${dayOf(iso)}.ndjson`);

/** Appends the record to its day's file and drops day files older than keepDays. */
export function writeRecord(dir, record, { keepDays = KEEP_DAYS } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = dayFile(dir, record.recordedAt);
  fs.appendFileSync(file, `${JSON.stringify(record)}\n`);
  const cutoff = new Date(Date.parse(record.recordedAt) - keepDays * 86_400_000).toISOString().slice(0, 10);
  const removed = [];
  for (const f of fs.readdirSync(dir)) {
    const m = /^(\d{4}-\d\d-\d\d)\.ndjson$/.exec(f);
    if (m && m[1] < cutoff) { fs.rmSync(path.join(dir, f)); removed.push(f); }
  }
  return { file, removed };
}

export function summaryMarkdown(record) {
  const head = `### Nightly status: ${record.workflow ?? "?"} / ${record.job ?? "?"}${record.project ? ` (${record.project})` : ""}: ${record.status.toUpperCase()}`;
  if (!record.problems.length) return `${head}\n\nEvery feed in this job updated.\n`;
  const rows = record.problems.map((p) => `- **${p.severity}** \`${p.feed}\`: ${p.label}${p.message ? `\n\n  \`\`\`\n  ${p.message.split("\n").join("\n  ")}\n  \`\`\`` : ""}`);
  return `${head}\n\n${rows.join("\n")}\n`;
}

export function parseRecords(text) {
  return String(text ?? "").split("\n").filter(Boolean).flatMap((l) => {
    try { const r = JSON.parse(l); return r && r.schema ? [r] : []; } catch { return []; }
  });
}

/** The newest line per workflow, job and project (a re-run supersedes the earlier line), oldest first. */
export function latestRecords(records) {
  const latest = new Map();
  for (const r of records) {
    const key = `${r.workflow}|${r.job}|${r.project ?? ""}`;
    const prev = latest.get(key);
    if (!prev || r.recordedAt >= prev.recordedAt) latest.set(key, r);
  }
  return [...latest.values()].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}

/**
 * Plain-text digest of a day's records: one line per job, problems indented. A job re-run
 * (same workflow, job and project, later runAttempt or later run) supersedes the earlier line,
 * so a recovered failure does not show as still open.
 */
export function formatReport(records, { onlyProblems = false } = {}) {
  const list = latestRecords(records);
  const lines = [];
  for (const r of list) {
    if (onlyProblems && r.status === "ok") continue;
    lines.push(`${r.status.toUpperCase().padEnd(4)} ${r.workflow} / ${r.job}${r.project ? ` [${r.project}]` : ""} at ${r.recordedAt}${r.runUrl ? ` ${r.runUrl}` : ""}`);
    for (const p of r.problems) lines.push(`     ${p.severity} ${p.feed}: ${p.label}${p.message ? ` | ${p.message.split("\n").join(" / ")}` : ""}`);
  }
  const bad = list.filter((r) => r.status !== "ok").length;
  lines.push(`${list.length} job(s) recorded, ${bad} with problems.`);
  return lines.join("\n");
}

export const PROBLEMS_ISSUE_TITLE = "Nightly pipeline problems";

/**
 * The issue the watchdog files for a day: the latest line of every job that recorded a problem,
 * plus the nightly-unpushed/* branches (a night whose commit push-main.sh gave up on). Null when
 * there is nothing to report.
 */
export function buildProblemsIssue({ records, parked = [], date, runUrl = "" }) {
  const bad = latestRecords(records).filter((r) => r.status !== "ok");
  if (bad.length === 0 && parked.length === 0) return null;
  const fence = "`".repeat(3);
  const content = [];
  if (bad.length) content.push(`Recorded problems:\n\n${fence}\n${formatReport(bad)}\n${fence}`);
  if (parked.length) {
    const list = parked.map((b) => `- \`${b}\``).join("\n");
    content.push(`Parked, unpushed nights (push-main.sh gave up; the commit is on the branch, not on main):\n\n${list}\n\nMerge or delete a branch once its night is handled.`);
  }
  const header = `Nightly status for ${date} (data/nightly-status/${date}.ndjson)${runUrl ? `, watchdog run ${runUrl}` : ""}. The report covers the last two UTC days: a job that failed three or more days ago and has not run since drops out, and the issue then closes.`;
  // content (no date, no run URL) is what the marker hashes, so an unchanged report is not posted again.
  const text = content.join("\n\n");
  return { title: PROBLEMS_ISSUE_TITLE, content: text, body: `${header}\n\n${text}` };
}

/** Hidden marker carrying a hash of the issue text, so an unchanged report is not posted again. */
export const problemsMarker = (body) => `<!-- nightly-problems:${createHash("sha256").update(body).digest("hex").slice(0, 16)} -->`;

/**
 * What the watchdog does with the one "Nightly pipeline problems" issue.
 *   issue: buildProblemsIssue's result (null when clean); open: the open issue as
 *   { number, bodies } (the issue body, then its comments, oldest first), or null.
 * A changed report is a new comment, an unchanged one is left alone, a clean day closes the issue.
 * (A job's line is superseded only by a later line of the same workflow, job and project; a watchdog
 * self-heal does not clear the nightly job's failure, the issue shows until that job itself records ok.)
 */
export function issueAction({ issue, open }) {
  if (!issue) return open ? { kind: "close", number: open.number, body: "The nightly status record for the last two days is clean, and no night is parked. Closing." } : { kind: "none" };
  const marker = problemsMarker(issue.content ?? issue.body);
  const body = `${issue.body}\n\n${marker}`;
  if (!open) return { kind: "create", title: issue.title, body };
  // The newest text (comment, else the issue body) that carries a marker: a human comment after it does not hide it.
  const newest = [...(open.bodies ?? [])].reverse().find((t) => /<!-- nightly-problems:[0-9a-f]+ -->/.test(String(t)));
  if (newest && String(newest).includes(marker)) return { kind: "none" };
  return { kind: "comment", number: open.number, body };
}
