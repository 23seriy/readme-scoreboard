const fs = require("fs");
const path = require("path");
const { LEAGUES } = require("../../src/config/leagues");
const {
  checkSeasonDates,
  validateSeasonWindow,
} = require("../../scripts/check-season-dates");

const workflow = fs.readFileSync(
  path.join(__dirname, "../../.github/workflows/check-season-dates.yml"),
  "utf8"
);

describe("daily season-date verification", () => {
  it("accepts a normalized opening date inside the API season window", () => {
    expect(validateSeasonWindow("La Liga", {
      startDate: "2026-06-01T00:00:00Z",
      endDate: "2027-06-01T23:59:59Z",
    })).toEqual([]);
  });

  it("reports an override that belongs to an older season year", () => {
    expect(validateSeasonWindow("La Liga", {
      startDate: "2027-08-20T00:00:00Z",
      endDate: "2028-06-01T23:59:59Z",
    }, new Date("2027-08-25T00:00:00Z"))).toEqual(["La Liga: normalized start 2027-08-15 is before API season start 2027-08-20"]);
  });

  it("compares calendar days, so a time-of-day difference is not a failure", () => {
    // The fixture calendar reports the opener's kick-off (08:00Z) while the
    // registry stores the day (00:00Z). Comparing instants made this look like
    // an earlier-season override and failed all 13 leagues whose override
    // reproduces the calendar date exactly, printing the SAME date on both
    // sides of the message.
    expect(validateSeasonWindow("MLS", {
      startDate: "2026-02-21T08:00:00Z",
      endDate: "2026-12-31T23:59:59Z",
    }, new Date("2026-09-27T00:00:00Z"))).toEqual([]);
  });

  it("still reports an override one day earlier than the API season", () => {
    // The day-level comparison must not go slack: a single day is a real
    // mismatch and is what the check exists to catch.
    expect(validateSeasonWindow("La Liga", {
      startDate: "2026-08-20T00:00:00Z",
      endDate: "2027-06-01T23:59:59Z",
    }, new Date("2026-09-27T00:00:00Z"))).toEqual(["La Liga: normalized start 2026-08-15 is before API season start 2026-08-20"]);
  });

  it("uses the next season year when ESPN returns an ended season", () => {
    expect(validateSeasonWindow("UEFA Europa League", {
      startDate: "2025-08-27T04:00:00Z",
      endDate: "2026-07-01T03:59:59Z",
    }, new Date("2026-08-20T00:00:00Z"))).toEqual([]);
  });

  it("accepts the retained fallback season when ESPN has rolled to the next one", () => {
    // UFC's feed started reporting the 2027 season on 2026-12-14 while the
    // registry fallback still covered the 2026 season. normalizeSeasonWindow
    // intentionally keeps that fallback window (the same behaviour the
    // Champions League rollover relies on), so its start is earlier than the
    // future API season by design — not an override that drifted.
    expect(validateSeasonWindow("UFC", {
      startDate: "2027-01-01T08:00:00Z",
      endDate: "2027-12-31T08:00:00Z",
    }, new Date("2026-12-14T12:00:00Z"))).toEqual([]);
  });

  it("still reports an earlier override after the fallback window has passed", () => {
    // Same earlier-than-API shape, but `now` is past the fallback window so it
    // is not retained and the mismatch is a real override mistake.
    expect(validateSeasonWindow("La Liga", {
      startDate: "2027-08-20T00:00:00Z",
      endDate: "2028-06-01T23:59:59Z",
    }, new Date("2027-08-10T00:00:00Z"))).toEqual(["La Liga: normalized start 2027-08-15 is before API season start 2027-08-20"]);
  });

  it("checks every registered league and collects request failures", async () => {
    const request = jest.fn(async (url) => {
      if (url.includes("soccer/esp.1")) throw new Error("upstream unavailable");
      return {
        data: {
          leagues: [{
            season: {
              startDate: "2026-01-01T00:00:00Z",
              endDate: "2027-12-31T23:59:59Z",
            },
          }],
        },
      };
    });

    const result = await checkSeasonDates(request);

    expect(result.checked).toBe(LEAGUES.length);
    expect(result.failures).toContain("La Liga: upstream unavailable");
    expect(request).toHaveBeenCalledTimes(LEAGUES.length);
  });

  it("runs daily with manual dispatch and read-only checkout", () => {
    expect(workflow).toContain('cron: "37 4 * * *"');
    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain("npm ci --ignore-scripts");
    expect(workflow).toContain("node scripts/check-season-dates.js");
    expect(workflow).toContain("contents: read");
  });
});
