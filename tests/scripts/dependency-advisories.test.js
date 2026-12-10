const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "../..");
const pkg = require(path.join(ROOT, "package.json"));
const security = fs.readFileSync(path.join(ROOT, "SECURITY.md"), "utf8");

// GHSA-gcqx-w48m-w2h4 (deepmerge prototype poisoning) cannot be fixed: 4.3.1 is
// the newest published version and the latest jest-config still requires it.
// The mitigation is therefore a deterministic pin plus a written decision, and
// both must not quietly disappear — an unexplained `overrides` entry is exactly
// the kind of thing a future contributor deletes as noise, and an undocumented
// accepted advisory looks like an oversight.
describe("deepmerge advisory (GHSA-gcqx-w48m-w2h4)", () => {
  it("pins deepmerge deterministically via overrides", () => {
    expect(pkg.overrides).toBeDefined();
    expect(pkg.overrides.deepmerge).toBe("4.3.1");
  });

  it("documents the advisory and why it cannot be patched", () => {
    expect(security).toContain("GHSA-gcqx-w48m-w2h4");
    expect(security).toMatch(/no patched version/i);
    // The version ceiling is the crux — without it a reader assumes an upgrade
    // path exists.
    expect(security).toContain("4.3.1");
  });

  it("records that it is dev-only, not shipped at runtime", () => {
    expect(security).toMatch(/devDependency/i);
    expect(security).toMatch(/jest-config/);
  });

  it("keeps the project from importing deepmerge itself", () => {
    // The accepted risk rests on jest-config being the only caller. If the
    // project ever imported deepmerge directly, that reasoning no longer holds
    // and this test should force the decision to be revisited.
    const sources = fs.readdirSync(path.join(ROOT, "src"), { recursive: true })
      .filter((file) => String(file).endsWith(".js"));
    expect(sources.length).toBeGreaterThan(0);
    for (const file of sources) {
      const code = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
      expect(code).not.toMatch(/require\(["']deepmerge["']\)/);
    }
  });

  it("keeps deepmerge out of the production dependency graph", () => {
    // If this ever fails, the advisory stops being dev-only and the accepted
    // risk above must be reconsidered rather than silently inherited.
    const prod = Object.keys(pkg.dependencies || {});
    expect(prod).not.toContain("deepmerge");

    const lock = require(path.join(ROOT, "package-lock.json"));
    const offenders = Object.entries(lock.packages || {})
      .filter(([, meta]) => meta.dev !== true)
      .filter(([, meta]) => {
        const deps = { ...(meta.dependencies || {}), ...(meta.peerDependencies || {}) };
        return Object.prototype.hasOwnProperty.call(deps, "deepmerge");
      })
      .map(([name]) => name);

    expect(offenders).toEqual([]);
  });
});

// GHSA-g3hv-75wg-m249, GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4 (minimatch),
// GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c, GHSA-c6wh-w8c3-cv3g (glob) and
// GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f (cross-spawn)
// all have fixes that no intermediate release accepts yet — Jest 30 still asks
// for glob@^13 and test-exclude@^8 still asks for minimatch@^10 — so the
// resolved versions are lifted via `overrides`. Deleting an override, lowering
// its floor, or a lockfile refresh that reintroduces the vulnerable copies, must
// fail loudly.
describe("transitive glob/minimatch/cross-spawn advisories", () => {
  const lock = require(path.join(ROOT, "package-lock.json"));

  const resolvedVersions = (name) =>
    Object.entries(lock.packages || {})
      .filter(([entry]) => entry === `node_modules/${name}` || entry.endsWith(`/node_modules/${name}`))
      .map(([, meta]) => meta.version);

  it("pins glob, minimatch and cross-spawn above their patched versions", () => {
    // Compare the override floors, not exact strings: a later advisory that
    // needs a newer patch must only raise the floor in package.json.
    expect(atLeastVersion(pkg.overrides.glob, 14, 0, 6)).toBe(true);
    expect(atLeastVersion(pkg.overrides.minimatch, 11, 0, 8)).toBe(true);
    expect(atLeastVersion(pkg.overrides["cross-spawn"], 7, 1, 1)).toBe(true);
  });

  it.each([
    ["glob", 14, 0, 6],
    ["minimatch", 11, 0, 8],
    ["cross-spawn", 7, 1, 1],
  ])("resolves every %s copy above the patched version", (name, major, minor, patch) => {
    const versions = resolvedVersions(name);
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      expect(isAtLeast(version, major, minor, patch)).toBe(true);
    }
  });

  it("documents the advisories behind each override", () => {
    expect(security).toContain("GHSA-g3hv-75wg-m249");
    expect(security).toContain("GHSA-3g3m-2fjr-6pw4");
    expect(security).toContain("GHSA-ghv9-86vm-4v8m");
  });
});

function atLeastVersion(range, major, minor, patch) {
  return isAtLeast(String(range ?? "").replace(/^[\^~>=v\s]+/, ""), major, minor, patch);
}

function isAtLeast(version, major, minor, patch) {
  const [actualMajor, actualMinor, actualPatch] = version.split("-")[0].split(".").map(Number);
  if (actualMajor !== major) return actualMajor > major;
  if (actualMinor !== minor) return actualMinor > minor;
  return actualPatch >= patch;
}
