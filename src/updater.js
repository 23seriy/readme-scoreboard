const fs = require("fs");
const path = require("path");

const DEFAULT_MARKER = "readme-scoreboard";

// The footer changes on every run, so README comparisons must ignore it: a
// board whose data has not moved would otherwise be committed on every
// scheduled run just to bump the timestamp.
const LAST_UPDATED_PATTERN = /_Last updated: [^_\n]+_/g;

function lastUpdatedLine(isoTimestamp) {
  return `_Last updated: ${isoTimestamp}_`;
}

function withoutLastUpdated(text) {
  return text.replace(LAST_UPDATED_PATTERN, "_Last updated_");
}

function hasMeaningfulChange(currentContent, newContent) {
  return withoutLastUpdated(currentContent) !== withoutLastUpdated(newContent);
}

function getMarkers(markerName) {
  const name = markerName || DEFAULT_MARKER;
  return {
    START_MARKER: `<!-- ${name} start -->`,
    END_MARKER: `<!-- ${name} end -->`,
  };
}

function parseTargetRepo(targetRepo) {
  const parts = typeof targetRepo === "string" ? targetRepo.split("/") : [];
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid TARGET_REPO format: "${targetRepo}". Expected: owner/repo`);
  }
  return { owner: parts[0], repo: parts[1] };
}

async function fetchReadme(octokit, owner, repo) {
  const { data } = await octokit.repos.getContent({ owner, repo, path: "README.md" });
  return data;
}

async function writeReadme(octokit, owner, repo, readmeData, content) {
  return octokit.repos.createOrUpdateFileContents({
    owner,
    repo,
    path: "README.md",
    message: "📊 Update sports stats via readme-scoreboard",
    content: Buffer.from(content).toString("base64"),
    sha: readmeData.sha,
  });
}

function decodeReadme(readmeData) {
  return Buffer.from(readmeData.content, "base64").toString("utf-8");
}

async function updateReadme(octokit, targetRepo, content, markerName) {
  const { owner, repo } = parseTargetRepo(targetRepo);

  console.log(`📝 Updating README in ${owner}/${repo}...`);

  let readmeData;
  try {
    readmeData = await fetchReadme(octokit, owner, repo);
  } catch (error) {
    throw new Error(`Failed to fetch README.md from ${owner}/${repo}: ${error.message}`, { cause: error });
  }

  const currentContent = decodeReadme(readmeData);
  const newReadme = injectContent(currentContent, content, markerName);

  if (!hasMeaningfulChange(currentContent, newReadme)) {
    console.log("ℹ️  No changes detected, skipping commit.");
    return false;
  }

  try {
    await writeReadme(octokit, owner, repo, readmeData, newReadme);
    console.log("✅ README.md updated successfully!");
    return true;
  } catch (error) {
    const status = error.status || error.response?.status;
    if (status !== 409) {
      throw new Error(`Failed to update README.md: ${error.message}`, { cause: error });
    }
  }

  // 409: the README moved between our read and write. Re-read it once and
  // re-apply the board on top of the newer version.
  try {
    const latestReadme = await fetchReadme(octokit, owner, repo);
    const latestContent = decodeReadme(latestReadme);
    const latestReadmeContent = injectContent(latestContent, content, markerName);

    if (!hasMeaningfulChange(latestContent, latestReadmeContent)) {
      console.log("ℹ️  No changes detected after refreshing README, skipping commit.");
      return false;
    }

    await writeReadme(octokit, owner, repo, latestReadme, latestReadmeContent);
    console.log("✅ README.md updated successfully after refreshing its version!");
    return true;
  } catch (error) {
    throw new Error(`Failed to update README.md: ${error.message}`, { cause: error });
  }
}

function injectContent(currentContent, content, markerName) {
  const { START_MARKER: start, END_MARKER: end } = getMarkers(markerName);
  const startIdx = currentContent.indexOf(start);
  const endIdx = currentContent.indexOf(end);

  if (startIdx === -1 || endIdx === -1) {
    throw new Error(
      `Marker not found in README.md. Add these lines where you want the stats:\n` +
      `  ${start}\n` +
      `  ${end}`
    );
  }

  if (startIdx >= endIdx) {
    throw new Error("Start marker must appear before end marker in README.md");
  }

  const before = currentContent.substring(0, startIdx + start.length);
  const after = currentContent.substring(endIdx);
  return `${before}\n${content}\n${after}`;
}

function updateReadmeLocal(workspacePath, content, markerName) {
  const readmePath = path.join(workspacePath, "README.md");
  console.log(`📝 Updating ${readmePath} (local file)...`);

  if (!fs.existsSync(readmePath)) {
    throw new Error(`README.md not found at ${readmePath}`);
  }

  const currentContent = fs.readFileSync(readmePath, "utf-8");
  const newReadme = injectContent(currentContent, content, markerName);

  if (!hasMeaningfulChange(currentContent, newReadme)) {
    console.log("ℹ️  No changes detected, skipping write.");
    return false;
  }

  fs.writeFileSync(readmePath, newReadme, "utf-8");
  console.log("✅ README.md updated on disk — workflow will commit if changed.");
  return true;
}

module.exports = { updateReadme, updateReadmeLocal, parseTargetRepo, injectContent, lastUpdatedLine, hasMeaningfulChange };
