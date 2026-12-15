#!/usr/bin/env node
// Builds the app and assembles a self-contained, PM2-ready folder: releases/vision-llm-<version>
//
// Usage: node scripts/package.js [major|minor|patch|none] [options]
//   (default bump: patch)
// Options:
//   --skip-build     package the existing .next build instead of building again
//   --skip-install   do not run "npm ci --omit=dev" inside the package (run it on the server)
//   --no-env         do not copy .env files into the package
//   --out <dir>      parent folder for the package (default: <project>/releases)
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const valueOf = (name) => {
  const i = args.indexOf(name);
  return i !== -1 ? args[i + 1] : undefined;
};
const bump = (args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--out") || "patch").toLowerCase();

if (!["major", "minor", "patch", "none"].includes(bump)) {
  console.error(`Invalid bump "${bump}". Use major | minor | patch | none.`);
  process.exit(1);
}

const run = (cmd, cwd = root) => execSync(cmd, { cwd, stdio: "inherit" });

// 1. Build (bumps the version unless "none"; rolls the bump back if the build fails).
if (!flag("--skip-build")) {
  run(`node scripts/build.js ${bump}`);
}

const { version } = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const nextDir = path.join(root, ".next");
if (!fs.existsSync(path.join(nextDir, "BUILD_ID"))) {
  console.error("No production build found in .next. Run without --skip-build.");
  process.exit(1);
}

const outParent = path.resolve(root, valueOf("--out") || "releases");
const name = `vision-llm-${version}`;
const dest = path.join(outParent, name);

// Only ever delete a previous package of this exact name.
if (fs.existsSync(dest)) {
  try {
    fs.rmSync(dest, { recursive: true, force: true });
  } catch (error) {
    console.error(`Could not replace ${dest}: ${error.message}`);
    console.error("Stop any process running from it (pm2 stop, open terminals) and try again.");
    process.exit(1);
  }
}
fs.mkdirSync(dest, { recursive: true });

const copy = (from, to = from, filter) => {
  const src = path.join(root, from);
  if (!fs.existsSync(src)) return false;
  fs.cpSync(src, path.join(dest, to), { recursive: true, filter });
  return true;
};

// 2. Copy what `next start` needs. Build caches and dev output are not needed at runtime.
const skipInNext = new Set([path.join(nextDir, "cache"), path.join(nextDir, "dev")]);
copy(".next", ".next", (src) => !skipInNext.has(src) && !/[\/]\.next[\/]trace/.test(src));
copy("public");
copy("package.json");
copy("package-lock.json");
copy("ecosystem.config.js");
copy("next.config.ts");
copy("web.config");
fs.writeFileSync(path.join(dest, ".next", "VERSION"), version + "\n");

// 3. Runtime configuration (VISION_API_URL is read by the server at runtime).
const copiedEnv = [];
if (!flag("--no-env")) {
  for (const file of [".env", ".env.production", ".env.local", ".env.production.local"]) {
    if (copy(file)) copiedEnv.push(file);
  }
}

fs.writeFileSync(
  path.join(dest, "DEPLOY.txt"),
  [
    `vision-llm ${version}`,
    "",
    "1. Install runtime dependencies (skip if node_modules is already present):",
    "     npm ci --omit=dev",
    "2. Check .env (VISION_API_URL must point at the vision backend).",
    "3. Start / reload under PM2 (port 3011 unless PORT is set):",
    "     npm run pm2:start && pm2 save",
    "",
    "Other commands: npm run pm2:status | pm2:logs | pm2:restart | pm2:stop",
    "",
  ].join("\n")
);

// 4. Install production dependencies so the folder runs as-is.
if (!flag("--skip-install")) {
  console.log("\nInstalling production dependencies...");
  try {
    run("npm ci --omit=dev --no-audit --no-fund", dest);
  } catch {
    // A lockfile that is out of sync with package.json makes `npm ci` refuse to run.
    // Fall back to `npm install` inside the package (the project's lockfile is not modified).
    console.warn("npm ci failed (lockfile out of sync?). Falling back to npm install --omit=dev.");
    run("npm install --omit=dev --no-audit --no-fund", dest);
  }
}

console.log(`\nPackage ready: ${dest}`);
console.log(`  version : ${version}`);
console.log(`  env     : ${copiedEnv.length ? copiedEnv.join(", ") : "not copied (create .env on the server)"}`);
console.log(`  modules : ${flag("--skip-install") ? "not installed (run npm ci --omit=dev there)" : "installed"}`);
console.log(`Start with: cd "${dest}" && npm run pm2:start`);
