import { describe, expect, it, vi } from "vitest";
import { handOffOnBudget, watchRunBounded } from "./onboard-run.js";

const step = { id: "snapshot-on-tiers", action: { workflow: "refresh-holders.yml" } };
const quietLogger = () => ({ log: vi.fn() });

describe("handOffOnBudget (budget expired between steps or while waiting on a run)", () => {
  it("dispatches round+1 with --redispatch and returns 0", () => {
    const ghFn = vi.fn();
    const logger = quietLogger();
    const code = handOffOnBudget({ args: { redispatch: true, round: 2 }, slug: "tel", step, logger, ghFn, maxRounds: 6 });
    expect(code).toBe(0);
    expect(ghFn).toHaveBeenCalledTimes(1);
    expect(ghFn).toHaveBeenCalledWith(["workflow", "run", "onboard-project.yml", "--ref", "main", "-f", "project=tel", "-f", "round=3"]);
    expect(ghFn.mock.calls.flat(2)).not.toContain("cancel");
  });

  it("prints the time-budget message without --redispatch and dispatches nothing", () => {
    const ghFn = vi.fn();
    const logger = quietLogger();
    const code = handOffOnBudget({ args: { redispatch: false, round: 1 }, slug: "tel", step, logger, ghFn, maxRounds: 6 });
    expect(code).toBe(0);
    expect(ghFn).not.toHaveBeenCalled();
    expect(logger.log.mock.calls.join("\n")).toMatch(/tel/);
  });

  it("does not redispatch past the last round", () => {
    const ghFn = vi.fn();
    handOffOnBudget({ args: { redispatch: true, round: 6 }, slug: "tel", step, logger: quietLogger(), ghFn, maxRounds: 6 });
    expect(ghFn).not.toHaveBeenCalled();
  });
});

describe("watchRunBounded", () => {
  it("reports timedOut when gh run watch is killed by the timeout, without cancelling the run", () => {
    const exec = vi.fn(() => {
      throw Object.assign(new Error("spawnSync gh ETIMEDOUT"), { code: "ETIMEDOUT", signal: "SIGTERM" });
    });
    const deadline = Date.now() + 5_000;
    expect(watchRunBounded(7, deadline, exec)).toEqual({ timedOut: true });
    expect(exec.mock.calls[0][1].slice(0, 3)).toEqual(["run", "watch", "7"]);
    expect(exec.mock.calls[0][2].timeout).toBeGreaterThan(0);
    expect(exec.mock.calls[0][2].timeout).toBeLessThanOrEqual(5_000);
    expect(exec.mock.calls.flat(2)).not.toContain("cancel");
  });

  it("treats a normal non-zero exit (failed run) as finished, not timed out", () => {
    const exec = vi.fn(() => {
      throw Object.assign(new Error("exit 1"), { status: 1 });
    });
    expect(watchRunBounded(7, Date.now() + 5_000, exec)).toEqual({ timedOut: false });
  });

  it("times out at once, without watching, when the deadline has passed", () => {
    const exec = vi.fn();
    expect(watchRunBounded(7, Date.now() - 1, exec)).toEqual({ timedOut: true });
    expect(exec).not.toHaveBeenCalled();
  });

  it("with no deadline (Infinity) waits with no timeout, as before", () => {
    const exec = vi.fn();
    expect(watchRunBounded(7, Infinity, exec)).toEqual({ timedOut: false });
    expect(exec.mock.calls[0][2]).not.toHaveProperty("timeout");
  });
});
