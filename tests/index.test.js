const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

describe("main", () => {
  const originalEnv = process.env;
  let updateReadme;
  let updateReadmeLocal;

  beforeEach(() => {
    jest.resetModules();
    process.env = {
      ...originalEnv,
      GH_TOKEN: "test-token",
      SPORT: "nba",
      TEAM: "LAL",
      GITHUB_WORKSPACE: "/tmp/github-workspace",
      TARGET_REPO: "",
    };

    updateReadme = jest.fn().mockResolvedValue(true);
    updateReadmeLocal = jest.fn();

    jest.doMock("@octokit/rest", () => ({
      Octokit: jest.fn(() => ({
        users: { getAuthenticated: jest.fn().mockResolvedValue({ data: { login: "octocat" } }) },
      })),
    }));
    jest.doMock("../src/updater", () => ({ ...jest.requireActual("../src/updater"), updateReadme, updateReadmeLocal }));
    jest.doMock("../src/renderers/markdown", () => ({ render: jest.fn(() => "scoreboard") }));
    jest.doMock("../src/adapters/nba", () => ({
      TEAM_EMOJI: {},
      getLogoUrl: jest.fn(() => "https://example.com/logo.png"),
      fetchData: jest.fn().mockResolvedValue({
        team: { abbreviation: "LAL", full_name: "Los Angeles Lakers" },
        record: {},
        recentGames: [],
      }),
    }));
    jest.spyOn(console, "log").mockImplementation();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it("uses the GitHub API when an Actions workspace and token are both present", async () => {
    const outputPath = path.join(os.tmpdir(), `readme-scoreboard-index-output-${process.pid}`);
    process.env.GITHUB_OUTPUT = outputPath;
    const { main } = require("../src/index");

    try {
      await main();

      expect(updateReadme).toHaveBeenCalledWith(expect.anything(), "octocat/octocat", expect.stringContaining("scoreboard\n\n_Last updated:"), undefined);
      expect(updateReadmeLocal).not.toHaveBeenCalled();
      expect(fs.readFileSync(outputPath, "utf8")).toBe("updated=true\nmode=live\ntarget_repo=octocat/octocat\n");
    } finally {
      fs.rmSync(outputPath, { force: true });
    }
  });

  it("renders live data without writing when dry run is enabled", async () => {
    process.env.GH_TOKEN = "";
    process.env.DRY_RUN = "true";

    const { main } = require("../src/index");

    await main();

    expect(updateReadme).not.toHaveBeenCalled();
    expect(updateReadmeLocal).not.toHaveBeenCalled();
  });

  it("rejects a sport path traversal before requiring any file", async () => {
    // SPORT feeds the adapter require path, so a value like
    // ../scripts/check-changelog used to execute that file's top-level code.
    // The allowlist must reject it before any require happens. Note the
    // probe lives under src/scripts: require("./adapters/../scripts/x")
    // from src/index.js resolves to src/scripts/x.
    const marker = path.join(os.tmpdir(), `readme-scoreboard-traversal-${process.pid}.txt`);
    const probeDir = path.join(__dirname, "..", "src", "scripts");
    const probe = path.join(probeDir, `traversal-probe-${process.pid}.js`);
    fs.mkdirSync(probeDir, { recursive: true });
    fs.writeFileSync(probe, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "executed");\nmodule.exports = {};`);
    process.env.SPORT = `../scripts/traversal-probe-${process.pid}`;
    const exitSpy = jest.spyOn(process, "exit").mockImplementation(() => { throw new Error("process.exit"); });
    const errorSpy = jest.spyOn(console, "error").mockImplementation();

    const { main } = require("../src/index");

    // Check for the marker before the finally below removes it — the
    // cleanup must not destroy the evidence this test is asserting on.
    let markerExisted;
    try {
      await expect(main()).rejects.toThrow("process.exit");
      markerExisted = fs.existsSync(marker);
    } finally {
      fs.rmSync(probeDir, { recursive: true, force: true });
      fs.rmSync(marker, { force: true });
    }
    expect(markerExisted).toBe(false);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("Unsupported sport"));
  });

  it("accepts explicit dry-run boolean values and rejects typos", () => {
    const { parseBoolean } = require("../src/index");

    expect(parseBoolean("true", "DRY_RUN")).toBe(true);
    expect(parseBoolean("1", "DRY_RUN")).toBe(true);
    expect(parseBoolean("yes", "DRY_RUN")).toBe(true);
    expect(parseBoolean("false", "DRY_RUN")).toBe(false);
    expect(parseBoolean("0", "DRY_RUN")).toBe(false);
    expect(parseBoolean("no", "DRY_RUN")).toBe(false);
    expect(() => parseBoolean("tru", "DRY_RUN")).toThrow(/DRY_RUN must be true or false/);
    expect(() => parseBoolean("maybe", "COMPACT")).toThrow(/COMPACT must be true or false/);
  });

  it("reports a bad input as a one-line error and exits 1", async () => {
    process.env.RECENT_GAMES = "9";
    const exitSpy = jest.spyOn(process, "exit").mockImplementation(() => { throw new Error("process.exit"); });
    const errorSpy = jest.spyOn(console, "error").mockImplementation();
    const { main } = require("../src/index");

    await expect(main()).rejects.toThrow("process.exit");
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("RECENT_GAMES must be a whole number"));
  });

  it("still writes the step summary and outputs when the run fails", async () => {
    const outputPath = path.join(os.tmpdir(), `readme-scoreboard-index-fail-output-${process.pid}`);
    const summaryPath = path.join(os.tmpdir(), `readme-scoreboard-index-fail-summary-${process.pid}`);
    process.env.GITHUB_OUTPUT = outputPath;
    process.env.GITHUB_STEP_SUMMARY = summaryPath;
    process.env.TARGET_REPO = "octocat/profile";
    updateReadme.mockRejectedValue(new Error("Marker not found in README.md. Add these lines\n  <!-- x -->"));
    jest.spyOn(process, "exit").mockImplementation(() => { throw new Error("process.exit"); });
    jest.spyOn(console, "error").mockImplementation();
    const { main } = require("../src/index");

    try {
      await expect(main()).rejects.toThrow("process.exit");
      expect(fs.readFileSync(outputPath, "utf8")).toBe("updated=false\nmode=live\ntarget_repo=octocat/profile\n");
      const summary = fs.readFileSync(summaryPath, "utf8");
      expect(summary).toContain("| Result | ❌ Failed: Marker not found in README.md. Add these lines |");
      expect(summary).toContain("| Team | LAL |");
    } finally {
      fs.rmSync(outputPath, { force: true });
      fs.rmSync(summaryPath, { force: true });
    }
  });
});

describe("multi-team, badge, and title helpers", () => {
  it("parses a comma-separated teams list and normalizes case", () => {
    const { parseTeams } = require("../src/index");
    expect(parseTeams("lal, bos,NYR", "LAL")).toEqual(["LAL", "BOS", "NYR"]);
    expect(parseTeams("", "LAL")).toEqual(["LAL"]);
    expect(parseTeams("  ", "LAL")).toEqual(["LAL"]);
    expect(parseTeams("LAL", "BOS")).toEqual(["LAL"]);
  });

  it("parses boolean badge input and rejects typos", () => {
    const { parseBoolean } = require("../src/index");
    expect(parseBoolean("true", "BADGE")).toBe(true);
    expect(parseBoolean("1", "BADGE")).toBe(true);
    expect(parseBoolean("false", "BADGE")).toBe(false);
    expect(parseBoolean(undefined, "BADGE")).toBe(false);
    expect(() => parseBoolean("maybe", "BADGE")).toThrow(/BADGE must be true or false/);
  });

  it("builds shields-style badges for each team", () => {
    const { buildBadge } = require("../src/index");
    const output = buildBadge("nba", ["LAL", "BOS"]);
    expect(output).toContain('https://img.shields.io/badge/NBA-LAL-orange?style=flat');
    expect(output).toContain('https://img.shields.io/badge/NBA-BOS-orange?style=flat');
    expect(output).toContain('<p align="center">');
  });

  it("badges abbreviations longer than three letters", () => {
    // Badges used to be scraped out of the rendered markdown with
    // /\(([A-Z]{2,3})\)/, so any longer abbreviation silently fell back to the
    // raw input. A third of the directory's abbreviations are longer.
    const { buildBadge } = require("../src/index");
    const output = buildBadge("greek", ["PAOK"]);
    expect(output).toContain("badge/GREEK-PAOK-orange");
  });

  it("parses the recent_games count and rejects values the feed cannot supply", () => {
    const { parseRecentGames } = require("../src/index");
    expect(parseRecentGames(undefined)).toBe(5);
    expect(parseRecentGames("")).toBe(5);
    expect(parseRecentGames("3")).toBe(3);
    expect(parseRecentGames("5")).toBe(5);
    expect(() => parseRecentGames("0")).toThrow(/1 to 5/);
    expect(() => parseRecentGames("6")).toThrow(/1 to 5/);
    expect(() => parseRecentGames("two")).toThrow(/1 to 5/);
    expect(() => parseRecentGames("2.5")).toThrow(/whole number/);
  });

  it("trims the recent-games list to the requested count", () => {
    const { trimRecentGames } = require("../src/index");
    const games = [1, 2, 3, 4, 5];
    expect(trimRecentGames(games, 3)).toEqual([1, 2, 3]);
    expect(trimRecentGames(games, 5)).toEqual(games);
    // A league with fewer results than requested keeps all of them.
    expect(trimRecentGames([1, 2], 5)).toEqual([1, 2]);
    // F1/tennis boards carry no game list at all; it must pass through intact.
    expect(trimRecentGames(undefined, 3)).toBeUndefined();
  });
});
