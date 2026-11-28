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
 * so `npm install` in any subdirectory would fail. This script clones `kovanica-sdk`
 * at the pinned SHA, builds it, and copies its source, and creates stub packages
 * for kovanica-l1 packages so that TypeScript can typecheck against them.
 */

import {
  cpSync,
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

/** Clone a Node.js package repo at a pinned SHA, build it, copy to targetDir. */
function cloneNodePackage(repoUrl, pinnedSha, targetDir) {
  console.log(`[prepare-deps] Cloning ${repoUrl} at ${pinnedSha}...`);
  const cacheDir = resolve(
    process.env.HOME || require("os").homedir(),
    ".cache",
    `kovanica-deps-${pinnedSha.slice(0, 12)}`,
  );

  if (!existsSync(join(cacheDir, "package.json"))) {
    rmSync(cacheDir, { recursive: true, force: true });
    mkdirSync(cacheDir, { recursive: true });
    execSync(`git clone "${repoUrl}" "${cacheDir}"`, { stdio: "inherit" });
    execSync(`git -C "${cacheDir}" checkout --detach ${pinnedSha}`, {
      stdio: "inherit",
    });
  }
  const verifiedHead = execSync(
    `git -C "${cacheDir}" rev-parse HEAD`,
    { encoding: "utf8" },
  ).trim();
  if (verifiedHead !== pinnedSha) {
    fail(`SHA verification failed: expected ${pinnedSha}, got ${verifiedHead}`);
  }

  // Build the SDK so dist/ exists for type resolution
  console.log(`[prepare-deps] Building kovanica-sdk at ${pinnedSha}...`);
  execSync("npm install", {
    cwd: cacheDir,
    stdio: "inherit",
    env: cleanEnv,
  });
  execSync("npm run build", { cwd: cacheDir, stdio: "inherit", env: cleanEnv });

  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

  const entries = [
    "package.json",
    "package-lock.json",
    "dist",
    "src",
    "README.md",
    "LICENSE",
    "tsconfig.json",
  ];
  for (const entry of entries) {
    const src = join(cacheDir, entry);
    if (existsSync(src)) {
      cpSync(src, join(targetDir, entry), { recursive: true, overwrite: true });
    }
  }

  // Install production dependencies in targetDir so dist/ imports (@noble/hashes etc.) resolve
  console.log(`[prepare-deps] Installing dependencies in ${targetDir}...`);
  execSync("npm install", { cwd: targetDir, stdio: "inherit", env: cleanEnv });

  // Create sibling symlink so file:../../kovanica-sdk in wallet-web and browser-extension resolves
  const siblingSdkDir = resolve(APPS_ROOT, "..", "kovanica-sdk");
  try {
    if (!existsSync(siblingSdkDir)) {
      symlinkSync(targetDir, siblingSdkDir, "dir");
      console.log(`[prepare-deps] Symlinked sibling ${siblingSdkDir} → ${targetDir}`);
    }
  } catch {}

  console.log(`[prepare-deps] Provisioned ${targetDir} (${pinnedSha})`);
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

  // Clone kovanica-sdk at the pinned SHA
  cloneNodePackage(
    pkg.kovanicaSdk.repository,
    SDK_PINNED_SHA,
    join(APPS_ROOT, "kovanica-sdk"),
  );

  // Create stubs for kovanica-l1 packages (Rust workspace, no real TS types)
  const l1Dir = join(APPS_ROOT, "kovanica-l1");
  mkdirSync(l1Dir, { recursive: true });
  mkdirSync(join(l1Dir, "packages"), { recursive: true });
  for (const pkgName of ["api-client", "comms", "signer"]) {
    createStubPackage(join(l1Dir, "packages"), pkgName);
  }

  // Override stub type declarations with proper named exports for @kovanica/* packages
  // that desktop/src/ imports from (both index.d.ts and src/index.ts for desktop tsconfig paths)
  const commsDir = join(l1Dir, "packages", "comms");
  const commsDts = `// Stub type declarations for @kovanica/comms
export type ChainHead = { height: number; heightHex: string };
export interface NetworkPreset {
  id: string;
  label: string;
  rpcUrl: string;
  chainId: number;
}
export function deriveCommsId(_publicKey: any): string;
export function createRpcClient(_rpcUrl: string): any;
export function fetchChainHead(_client: any): Promise<ChainHead>;
export const LOCAL_RPC_URL: string;
export const NETWORK_PRESETS: NetworkPreset[];
`;
  const commsSrc = `export type ChainHead = { height: number; heightHex: string };
export interface NetworkPreset {
  id: string;
  label: string;
  rpcUrl: string;
  chainId: number;
}
export function deriveCommsId(_publicKey: any): string { return ""; }
export function createRpcClient(_rpcUrl: string): any { return {}; }
export async function fetchChainHead(_client: any): Promise<ChainHead> { return { height: 0, heightHex: "0x0" }; }
export const LOCAL_RPC_URL: string = "http://localhost:8545";
export const NETWORK_PRESETS: NetworkPreset[] = [];
`;
  writeFileSync(join(commsDir, "index.d.ts"), commsDts);
  mkdirSync(join(commsDir, "src"), { recursive: true });
  writeFileSync(join(commsDir, "src", "index.ts"), commsSrc);

  const signerDir = join(l1Dir, "packages", "signer");
  const signerDts = `// Stub type declarations for @kovanica/signer
export function encodeAddress(_publicKey: any): string;
export function keyFromHexSeed(_seedHex: string): Promise<{ publicKey: Uint8Array }>;
`;
  const signerSrc = `export function encodeAddress(_publicKey: any): string { return ""; }
export async function keyFromHexSeed(_seedHex: string): Promise<{ publicKey: Uint8Array }> { return { publicKey: new Uint8Array() }; }
`;
  writeFileSync(join(signerDir, "index.d.ts"), signerDts);
  mkdirSync(join(signerDir, "src"), { recursive: true });
  writeFileSync(join(signerDir, "src", "index.ts"), signerSrc);

  const apiDir = join(l1Dir, "packages", "api-client");
  mkdirSync(join(apiDir, "src"), { recursive: true });
  writeFileSync(join(apiDir, "src", "index.ts"), "export {};\n");

  console.log(`[prepare-deps] Created typed stubs for @kovanica/comms, @kovanica/signer, and @kovanica/api-client`);

  writeFileSync(join(l1Dir, "Cargo.toml"), '[workspace]\nmembers = []\n');
  writeFileSync(join(l1Dir, ".tested-revision"), `${L1_PINNED_SHA}\n`);
  console.log(`[prepare-deps] Provisioned ${l1Dir} (stub)`);

  // Run npm install in each app (wallet-web/browser-extension resolve file:../../kovanica-sdk)
  npmInstallInApps();

  // Create @kovanica/* symlinks in desktop/node_modules pointing to stubs
  const desktopDir = join(APPS_ROOT, "desktop");
  const desktopNodeModules = join(desktopDir, "node_modules");
  const desktopKovanicaScope = join(desktopNodeModules, "@kovanica");
  mkdirSync(desktopKovanicaScope, { recursive: true });
  const l1PackagesDir = join(l1Dir, "packages");
  for (const pkgName of ["api-client", "comms", "signer"]) {
    symlinkPackage(desktopKovanicaScope, pkgName, l1PackagesDir);
  }

  // Create kovanica-sdk symlinks in wallet-web and browser-extension node_modules
  const sdkDir = join(APPS_ROOT, "kovanica-sdk");
  for (const app of ["wallet-web", "browser-extension"]) {
    const appNodeModules = join(APPS_ROOT, app, "node_modules");
    mkdirSync(appNodeModules, { recursive: true });
    symlinkPackage(appNodeModules, "kovanica-sdk", APPS_ROOT);
  }

  // Also install deps in kovanica-apps root so zustand etc. are available
  console.log(`[prepare-deps] npm install in kovanica-apps root...`);
  execSync("npm install", { cwd: APPS_ROOT, stdio: "inherit", env: cleanEnv });

  console.log("[prepare-deps] All dependencies provisioned successfully.");
}

main();
