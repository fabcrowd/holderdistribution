#!/usr/bin/env node
/**
 * nightly-status.js: the never-fail run record of the scheduled workflows (scripts/lib/nightlyStatus.js).
 *
 *   node scripts/nightly-status.js run --feed <id> [--label "..."] [--severity fail|warn] [--skip-env VAR] -- <cmd> [args...]
 *       Runs the command with its output passed through. Exit 0 from the command: exit 0. Anything else:
 *       records the feed with the command's own refusal/error lines, writes VAR=1 to $GITHUB_ENV (so
 *       later steps that depend on this one can skip), prints a warning annotation, and exits 0.
 *   node scripts/nightly-status.js outcome --feed <id> --outcome <steps.x.outcome> [--label ...] [--severity ...]
 *       Records the feed when the outcome is "failure" or "cancelled" (a step killed by its timeout).
 *   node scripts/nightly-status.js record --feed <id> --message "..." [--label ...] [--severity ...]
 *   node scripts/nightly-status.js publish [--job <name>] [--workflow <id>] [--project <slug>] [--no-push]
 *       Folds this job's entries into one line of data/nightly-status/<UTC day>.ndjson, writes the job
 *       summary, and commits and pushes that line from a scratch worktree of origin/main (so nothing else
 *       in the job's checkout is touched) through scripts/push-main.sh. Exits 1 only when the record
 *       itself cannot be pushed: then the job's red status is the last signal left.
 *   node scripts/nightly-status.js report [--date YYYY-MM-DD] [--file <path>] [--problems] [--json]
 *       Prints a day's records (default: today, UTC) as a digest.
 *   node scripts/nightly-status.js report --issue [--date ...] [--file <path>] [--parked <file of branch names>]
 *       Prints {title, body} JSON for the watchdog's issue (problems of the day's latest job lines plus the parked
 *       nightly-unpushed/* branches), or nothing when there is nothing to report.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  STATUS_DIR, appendEntry, buildProblemsIssue, buildRecord, entriesPath, extractMessage, formatReport, parseRecords, readEntries, summaryMarkdown, writeRecord,
} from "./lib/nightlyStatus.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { out.cmd = argv.slice(i + 1); break; }
    if (a.startsWith("--")) {
      const key = a.slice(2);
      if (["no-push", "problems", "json", "issue"].includes(key)) out[key] = true;
      else out[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

const annotation = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "").replace(/\n/g, "%0A");

function record(args, message) {
  if (!args.feed) throw new Error("--feed is required");
  const e = appendEntry(entriesPath(), { feed: args.feed, label: args.label, severity: args.severity, message, step: args.step });
  console.log(`::warning title=${annotation(`Feed not updated: ${e.feed}`)}::${annotation(`${e.label}${e.message ? `: ${e.message}` : ""}`)}`);
  return e;
}

async function run(args) {
  if (!args.cmd?.length) throw new Error("run needs -- <command>");
  const tail = [];
  const keep = (chunk, sink) => {
    sink.write(chunk);
    for (const line of chunk.toString("utf8").split("\n")) {
      tail.push(line);
      if (tail.length > 300) tail.shift();
    }
  };
  const code = await new Promise((resolve) => {
    const child = spawn(args.cmd[0], args.cmd.slice(1), { stdio: ["inherit", "pipe", "pipe"] });
    child.stdout.on("data", (c) => keep(c, process.stdout));
    child.stderr.on("data", (c) => keep(c, process.stderr));
    child.on("error", (err) => { tail.push(`could not start ${args.cmd[0]}: ${err.message}`); resolve(127); });
    child.on("close", (c, sig) => resolve(c ?? (sig ? 128 : 1)));
  });
  if (code === 0) return 0;
  const why = extractMessage(tail);
  record(args, `exit ${code}${why ? `\n${why}` : ""}`);
  if (args["skip-env"] && process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, `${args["skip-env"]}=1\n`);
  return 0;
}

function gitIdentityEnv() {
  const env = { ...process.env };
  env.GIT_AUTHOR_NAME ??= "github-actions[bot]";
  env.GIT_AUTHOR_EMAIL ??= "action@github.com";
  env.GIT_COMMITTER_NAME ??= env.GIT_AUTHOR_NAME;
  env.GIT_COMMITTER_EMAIL ??= env.GIT_AUTHOR_EMAIL;
  return env;
}

function publish(args) {
  const rec = buildRecord({ entries: readEntries(entriesPath()), workflow: args.workflow, job: args.job, project: args.project ?? process.env.HD_PROJECT_SLUG ?? process.env.HD_PROJECT });
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summaryMarkdown(rec)}\n`);
  console.log(JSON.stringify(rec));
  if (args["no-push"]) {
    const { file } = writeRecord(path.resolve(args.dir ?? STATUS_DIR), rec);
    console.log(`wrote ${file} (not pushed)`);
    return 0;
  }
  const env = gitIdentityEnv();
  const git = (cwd, ...a) => execFileSync("git", a, { cwd, env, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" });
  const wt = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), "hd-status-wt-"));
  try {
    git(process.cwd(), "fetch", "-q", "origin", "main");
    git(process.cwd(), "worktree", "add", "-q", "--detach", wt, "origin/main");
    const { file } = writeRecord(path.join(wt, STATUS_DIR), rec);
    git(wt, "add", "-A", "--", STATUS_DIR);
    const what = `${rec.workflow ?? "?"} / ${rec.job ?? "?"}${rec.project ? ` (${rec.project})` : ""}`;
    git(wt, "commit", "-q", "-m", `Nightly status: ${what}: ${rec.status} [skip netlify]`);
    const pushScript = fs.existsSync(path.join(wt, "scripts/push-main.sh")) ? "scripts/push-main.sh" : path.join(HERE, "push-main.sh");
    const res = spawnSync("bash", [pushScript], { cwd: wt, env: { ...env, PUSH_MAIN_SOFT: "0" }, stdio: "inherit" });
    if (res.status !== 0) {
      console.log(`::error title=Nightly status not pushed::the run record for ${what} could not be pushed to main (status ${rec.status}); it is in this job's summary`);
      return 1;
    }
    console.log(`pushed ${path.relative(wt, file)}`);
    return 0;
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", wt], { cwd: process.cwd(), stdio: "ignore" });
    fs.rmSync(wt, { recursive: true, force: true });
  }
}

function report(args) {
  const date = args.date ?? new Date().toISOString().slice(0, 10);
  const file = args.file ?? path.join(STATUS_DIR, `${date}.ndjson`);
  // The issue covers yesterday too: refresh-wallet-flows runs after the watchdog's own daily run.
  const yesterday = new Date(Date.parse(`${date}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const files = args.issue && !args.file ? [path.join(STATUS_DIR, `${yesterday}.ndjson`), file] : [file];
  const records = files.flatMap((f) => (fs.existsSync(f) ? parseRecords(fs.readFileSync(f, "utf8")) : []));
  if (args.issue) {
    const parked = args.parked && fs.existsSync(args.parked) ? fs.readFileSync(args.parked, "utf8").split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
    const issue = buildProblemsIssue({ records, parked, date, runUrl: process.env.GITHUB_RUN_ID && process.env.GITHUB_REPOSITORY ? `${process.env.GITHUB_SERVER_URL ?? "https://github.com"}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : "" });
    if (issue) console.log(JSON.stringify(issue));
  } else if (args.json) console.log(JSON.stringify({ date, file, records }, null, 2));
  else console.log(records.length ? formatReport(records, { onlyProblems: args.problems }) : `no records in ${file}`);
  return 0;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const cmd = args._[0];
  switch (cmd) {
    case "run": return run(args);
    case "outcome":
      if (args.outcome === "failure" || args.outcome === "cancelled") record(args, args.message ?? `step ${args.outcome === "cancelled" ? "was cancelled (timeout)" : "failed"}; see its log`);
      return 0;
    case "record": record(args, args.message ?? ""); return 0;
    case "publish": return publish(args);
    case "report": return report(args);
    default:
      console.error("usage: nightly-status.js run|outcome|record|publish|report (see the header)");
      return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (err) => {
    // The status tool must never be the thing that turns a run red, except publish (handled above).
    console.log(`::warning title=nightly-status.js crashed::${annotation(err?.stack ?? err)}`);
    process.exit(process.argv[2] === "publish" ? 1 : 0);
  });
}
