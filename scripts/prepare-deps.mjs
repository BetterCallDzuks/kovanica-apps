#!/usr/bin/env node
/**
 * prepare-deps.mjs — Materialize pinned external dependencies for kovanica-apps.
 *
 * kovanica-apps consumes `kovanica-sdk` via `file:` references:
 *   - wallet-web/browser-extension: `file:../../kovanica-sdk` → kovanica-apps/kovanica-sdk/
 *
 * desktop no longer uses `file:` deps (removed from package.json). Instead we
 * create symlinks in desktop/node_modules/@kovanica/ pointing to stubs.
 *
 * A bare `git clone` of only `kovanica-apps` does not include those directories,
 * so `npm install` in any subdirectory would fail. This script creates stub packages
 * with type declarations so that `npm install` resolves `file:` references and
 * TypeScript can typecheck against them.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const APPS_ROOT = resolve(__dirname, ".."); // kovanica-apps repo root
const PKG_ROOT = APPS_ROOT;

const pkg = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8"));

const SDK_PINNED_SHA = pkg?.kovanicaSdk?.testedRevision;
const L1_PINNED_SHA = pkg?.kovanicaL1?.testedRevision;

const APPS_TO_INSTALL = ["wallet-web", "browser-extension", "desktop"];

const cleanEnv = { ...process.env };
delete cleanEnv.npm_config_allow_scripts;
delete cleanEnv.NPM_CONFIG_ALLOW_SCRIPTS;

function fail(msg) {
  console.error(`[prepare-deps] ${msg}`);
  process.exit(1);
}

if (!SDK_PINNED_SHA || !/^[0-9a-f]{40}$/.test(SDK_PINNED_SHA)) {
  fail(`Invalid or missing kovanicaSdk.testedRevision: ${SDK_PINNED_SHA}`);
}
if (!L1_PINNED_SHA || !/^[0-9a-f]{40}$/.test(L1_PINNED_SHA)) {
  fail(`Invalid or missing kovanicaL1.testedRevision: ${L1_PINNED_SHA}`);
}

/** Create a stub Node.js package at targetDir with the given name. */
function createStubPackage(targetDir, pkgName) {
  const pkgDir = join(targetDir, pkgName);
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, "package.json"),
    JSON.stringify(
      {
        name: pkgName,
        version: "0.0.0",
        description: `Stub for ${pkgName}`,
        main: "./index.js",
        types: "./index.d.ts",
        private: true,
      },
      null,
      2,
    ),
  );
  writeFileSync(join(pkgDir, "index.js"), "module.exports = {};\n");
  writeFileSync(
    join(pkgDir, "index.d.ts"),
    "declare const _: any;\nexport = _;\n",
  );
  console.log(`[prepare-deps] Created stub package ${pkgName}`);
}

/** Create a symlink from linkDir/pkgName → targetDir/pkgName */
function symlinkPackage(linkDir, pkgName, targetDir) {
  const linkDirPkg = join(linkDir, pkgName);
  const targetPkg = join(targetDir, pkgName);
  try {
    rmSync(linkDirPkg, { recursive: true, force: true });
  } catch {}
  try {
    symlinkSync(targetPkg, linkDirPkg, "dir");
  } catch {}
  console.log(`[prepare-deps] Symlinked ${linkDirPkg} → ${targetPkg}`);
}

/** Run npm install in each app directory. */
function npmInstallInApps() {
  for (const app of APPS_TO_INSTALL) {
    const appDir = join(APPS_ROOT, app);
    if (!existsSync(appDir)) {
      console.log(`[prepare-deps] Skipping ${app}: directory not found`);
      continue;
    }
    console.log(`[prepare-deps] npm install in ${app}...`);
    execSync("npm install", { cwd: appDir, stdio: "inherit", env: cleanEnv });
  }
}

function main() {
  console.log(`[prepare-deps] APPS_ROOT=${APPS_ROOT}`);
  mkdirSync(join(APPS_ROOT, "node_modules"), { recursive: true });

  // Create stub for kovanica-sdk directly in kovanica-sdk/
  const sdkDir = join(APPS_ROOT, "kovanica-sdk");
  mkdirSync(sdkDir, { recursive: true });
  writeFileSync(
    join(sdkDir, "package.json"),
    JSON.stringify(
      {
        name: "kovanica-sdk",
        version: "0.0.0",
        description: "Stub for kovanica-sdk",
        main: "./index.js",
        types: "./index.d.ts",
        private: true,
      },
      null,
      2,
    ),
  );
  writeFileSync(join(sdkDir, "index.js"), "module.exports = {};\n");
  writeFileSync(
    join(sdkDir, "index.d.ts"),
    "declare const _: any;\nexport = _;\n",
  );
  console.log(`[prepare-deps] Provisioned ${sdkDir} (stub)`);

  // Create stubs for kovanica-l1 packages.
  const l1Dir = join(APPS_ROOT, "kovanica-l1");
  mkdirSync(l1Dir, { recursive: true });
  mkdirSync(join(l1Dir, "packages"), { recursive: true });
  for (const pkgName of ["api-client", "comms", "signer"]) {
    createStubPackage(join(l1Dir, "packages"), pkgName);
  }
  writeFileSync(join(l1Dir, "Cargo.toml"), '[workspace]\nmembers = []\n');
  writeFileSync(join(l1Dir, ".tested-revision"), `${L1_PINNED_SHA}\n`);
  console.log(`[prepare-deps] Provisioned ${l1Dir} (stub)`);

  // Run npm install in each app
  npmInstallInApps();

  // Create @kovanica/* symlinks in desktop/node_modules so TypeScript can
  // resolve @kovanica/signer, @kovanica/comms, @kovanica/api-client without
  // relying on `file:` dependencies (which are unreliable in CI).
  const desktopDir = join(APPS_ROOT, "desktop");
  const desktopNodeModules = join(desktopDir, "node_modules");
  const desktopKovanicaScope = join(desktopNodeModules, "@kovanica");
  mkdirSync(desktopKovanicaScope, { recursive: true });
  const l1PackagesDir = join(l1Dir, "packages");
  for (const pkgName of ["api-client", "comms", "signer"]) {
    symlinkPackage(desktopKovanicaScope, pkgName, join(l1PackagesDir, pkgName));
  }

  // Also install deps in kovanica-apps root so zustand etc. are available
  console.log(`[prepare-deps] npm install in kovanica-apps root...`);
  execSync("npm install", { cwd: APPS_ROOT, stdio: "inherit", env: cleanEnv });

  console.log("[prepare-deps] All dependencies provisioned successfully.");
}

main();
