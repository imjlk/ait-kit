// Regression tests for scripts/tag-released-packages.mjs, on local fixtures only
// (no git, npm or GitHub calls). Run by scripts/test-package-tarballs.mjs.
import { changelogSection, isPublishable, packagesToTag, tagName } from "./tag-released-packages.mjs";

const failures = [];
let passed = 0;
function check(name, body) {
  try {
    body();
    passed += 1;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
const pkg = (name, version, extra = {}) => JSON.stringify({ name, version, publishConfig: { access: "public" }, ...extra });

check("tag names follow <name>-v<version>", () => {
  equal(tagName("@ait-kit/sdk", "0.8.0"), "@ait-kit/sdk-v0.8.0");
});
check("selects publishable packages like publish-oidc.sh", () => {
  equal(isPublishable({ publishConfig: { access: "public" } }), true);
  equal(isPublishable({ private: true, publishConfig: { access: "public" } }), false);
  equal(isPublishable({}), false);
});
check("tags only packages whose version changed, and new packages", () => {
  const files = {
    "base:packages/sdk/package.json": pkg("@ait-kit/sdk", "0.8.0"),
    "head:packages/sdk/package.json": pkg("@ait-kit/sdk", "0.8.0"),
    "base:packages/api-core/package.json": pkg("@ait-kit/api-core", "0.8.0"),
    "head:packages/api-core/package.json": pkg("@ait-kit/api-core", "0.9.0"),
    "head:packages/new/package.json": pkg("@ait-kit/new", "0.1.0"),
    "head:packages/internal/package.json": pkg("@ait-kit/internal", "1.0.0", { private: true }),
  };
  const readAt = (ref, path) => files[`${ref}:${path}`] ?? null;
  const got = packagesToTag(["api-core", "internal", "new", "sdk"], readAt, "base", "head").map((t) => t.tag);
  equal(got, ["@ait-kit/api-core-v0.9.0", "@ait-kit/new-v0.1.0"]);
});
check("release notes are the version's CHANGELOG section", () => {
  const changelog = "# @ait-kit/sdk\n\n## 0.8.0 — 2026-11-10\n\n### Minor changes\n\n- A\n\n## 0.7.0 — 2026-10-15\n\n- B\n";
  equal(changelogSection(changelog, "0.8.0"), "### Minor changes\n\n- A");
  equal(changelogSection(changelog, "0.7.0"), "- B");
  equal(changelogSection(changelog, "0.6.0"), "");
  equal(changelogSection("## 0.8.0-beta.1\n- x\n## 0.8.0\n- y\n", "0.8.0"), "- y");
});

console.log(`tag-released-packages selftest: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) process.exit(1);
