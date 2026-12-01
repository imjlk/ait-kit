#!/usr/bin/env node
// Create a `<name>-v<version>` git tag and GitHub Release for every publishable
// package whose version changed in a release commit, after publish.yml has put
// that version on npm. ait-kit published to npm without any git tag before this,
// so a consumer could not diff or link one version to another.
//
// Usage: node scripts/tag-released-packages.mjs --base <sha> --head <sha> [--dry-run]
//
// Only packages whose `version` differs between base and head are tagged, so a
// package that did not move is never tagged at a later commit than the one it
// was released from. An existing tag is left alone, and a version not on npm is
// an error (publish.yml runs this only after its publish job succeeded).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The same selection publish-oidc.sh uses: not private, publishConfig.access public. */
export function isPublishable(manifest) {
  return manifest?.private !== true && manifest?.publishConfig?.access === "public";
}

export function tagName(name, version) {
  return `${name}-v${version}`;
}

/** The body of `## <version>` in a Sampo CHANGELOG.md, up to the next `## ` heading. */
export function changelogSection(changelog, version) {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => line.startsWith("## ") && line.slice(3).trim().split(/\s/)[0] === version);
  if (start < 0) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].startsWith("## ")) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n").trim();
}

/**
 * Packages to tag: publishable at head, with a version that differs from base
 * (or no manifest at base). `readAt(ref, path)` returns file text or null.
 */
export function packagesToTag(dirs, readAt, base, head) {
  const result = [];
  for (const dir of dirs) {
    const path = `packages/${dir}/package.json`;
    const headText = readAt(head, path);
    if (headText == null) continue;
    const manifest = JSON.parse(headText);
    if (!isPublishable(manifest)) continue;
    const baseText = readAt(base, path);
    const baseVersion = baseText == null ? null : JSON.parse(baseText).version;
    if (baseVersion === manifest.version) continue;
    result.push({ dir, name: manifest.name, version: manifest.version, tag: tagName(manifest.name, manifest.version) });
  }
  return result;
}

function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
}

function readAt(ref, path) {
  try {
    return execFileSync("git", ["show", `${ref}:${path}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function remoteTagExists(tag) {
  return git(["ls-remote", "--tags", "origin", `refs/tags/${tag}`]).trim() !== "";
}

function onNpm(name, version) {
  try {
    return execFileSync("npm", ["view", `${name}@${version}`, "version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === version;
  } catch {
    return false;
  }
}

function argValue(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const base = argValue(args, "--base");
  const head = argValue(args, "--head");
  if (!base || !head) throw new Error("usage: tag-released-packages.mjs --base <sha> --head <sha> [--dry-run]");
  const headSha = git(["rev-parse", head]).trim();
  const dirs = readdirSync(join(ROOT, "packages"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const targets = packagesToTag(dirs, readAt, base, head);
  if (targets.length === 0) {
    console.log("No publishable package version changed; nothing to tag.");
    return;
  }
  const missing = [];
  for (const target of targets) {
    if (remoteTagExists(target.tag)) {
      console.log(`Tag ${target.tag} already exists; skipping.`);
      continue;
    }
    if (!dryRun && !onNpm(target.name, target.version)) {
      missing.push(`${target.name}@${target.version}`);
      continue;
    }
    const changelogPath = join(ROOT, "packages", target.dir, "CHANGELOG.md");
    const notes = (existsSync(changelogPath) && changelogSection(readFileSync(changelogPath, "utf8"), target.version)) ||
      `${target.name} ${target.version}`;
    if (dryRun) {
      console.log(`[dry-run] would tag ${target.tag} at ${headSha} with ${notes.split("\n").length} line(s) of notes`);
      continue;
    }
    const dir = mkdtempSync(join(tmpdir(), "ait-kit-release-notes-"));
    try {
      const notesFile = join(dir, "notes.md");
      writeFileSync(notesFile, `${notes}\n`);
      execFileSync("gh", ["release", "create", target.tag, "--target", headSha, "--title", target.tag, "--notes-file", notesFile, "--latest=false"], {
        cwd: ROOT,
        stdio: "inherit",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  if (missing.length > 0) throw new Error(`not on npm, so not tagged: ${missing.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
