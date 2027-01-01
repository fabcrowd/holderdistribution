import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AsOfBadge } from "./AsOfBadge";

/** Noon UTC on a data day, which is the next local day far enough east. */
const iso = "2026-03-10T12:00:00Z";
const utc = (options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });

describe("AsOfBadge", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("formats a data day in UTC", () => {
    const format = vi.spyOn(Date.prototype, "toLocaleDateString");
    const html = renderToStaticMarkup(<AsOfBadge iso={iso} utcDay />);
    expect(html).toContain(utc({ month: "short", day: "numeric" }));
    expect(html).toContain(utc({ month: "short", day: "numeric", year: "numeric" }));
    expect(format.mock.calls.some(([, options]) => options?.timeZone === "UTC")).toBe(true);
  });

  it("leaves a timestamp in the viewer's time zone", () => {
    const format = vi.spyOn(Date.prototype, "toLocaleDateString");
    renderToStaticMarkup(<AsOfBadge iso={iso} />);
    expect(format.mock.calls.every(([, options]) => options?.timeZone === undefined)).toBe(true);
  });
});
