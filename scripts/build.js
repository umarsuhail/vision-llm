#!/usr/bin/env node
// Production build with semver bump.
// Usage: node scripts/build.js [major|minor|patch|none]   (default: patch)
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const pkgPath = path.join(root, "package.json");
const type = (process.argv[2] || "patch").toLowerCase();

if (!["major", "minor", "patch", "none"].includes(type)) {
  console.error(`Invalid bump "${type}". Use major | minor | patch | none.`);
  process.exit(1);
}

const read = () => JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const before = read().version;

if (type !== "none") {
  execSync(`npm version ${type} --no-git-tag-version`, { cwd: root, stdio: "ignore" });
}
const after = read().version;
console.log(`Version: ${before} -> ${after}`);

try {
  execSync("npx next build", {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "production" },
  });
  fs.writeFileSync(path.join(root, ".next", "VERSION"), after + "\n");
  console.log(`\nBuild OK (v${after}). Start with: npm run pm2:start`);
} catch {
  // Roll back the bump so a failed build doesn't burn a version number.
  if (type !== "none") {
    execSync(`npm version ${before} --no-git-tag-version --allow-same-version`, { cwd: root, stdio: "ignore" });
    console.error(`Build failed. Version rolled back to ${before}.`);
  }
  process.exit(1);
}
