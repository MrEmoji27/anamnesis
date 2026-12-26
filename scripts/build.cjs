const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const args = process.argv.slice(2);
const isAlpha = args.includes('--alpha');
// Anything that is not --alpha is handed to `tauri build`. The Linux container
// uses it to pass --bundles deb,appimage; nothing on Windows passes anything,
// so that command is unchanged. This exists so the alpha version rewrite has
// one home rather than being copied into the container's build script.
const tauriArgs = args.filter(a => a !== '--alpha');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const tauriConfPath = path.join(rootDir, 'src-tauri', 'tauri.conf.json');
// Load configurations
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));

// Determine versions. Read from package.json rather than a literal: this used
// to be hardcoded, so running a build silently reverted whatever the version
// had been bumped to.
const baseVersion = (pkg.version || '0.0.0').replace(/-alpha$/, '');
const version = isAlpha ? `${baseVersion}-alpha` : baseVersion;

// Update package.json
pkg.version = version;
fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

// Update tauri.conf.json
tauriConf.version = version;
fs.writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + '\n');

// Update src/version.ts (APP_VERSION constant used in backups/exports)
const versionTsPath = path.join(rootDir, 'src', 'version.ts');
let versionTs = fs.readFileSync(versionTsPath, 'utf8');
versionTs = versionTs.replace(/export const APP_VERSION = '[^']+';/, `export const APP_VERSION = '${version}';`);
fs.writeFileSync(versionTsPath, versionTs);

// NOTE: SettingsModal is intentionally NOT touched here anymore. The About
// tab renders {APP_VERSION} from src/version.ts (single source of truth);
// the old regex rewrite kept hardcoding the version string into the JSX,
// orphaning the APP_VERSION import (build break under noUnusedLocals).

console.log(`[Build Prep] Switched configurations to: Version=${version}, AlphaMode=${isAlpha}`);

// The compiler writes the full path of every source file into the program, for
// panic messages. That puts the builder's user name in the installer hundreds
// of times. Say `~` instead of the home folder.
const env = { ...process.env };
if (!env.RUSTFLAGS && !env.CARGO_ENCODED_RUSTFLAGS) {
  // The encoded form is split on this character, so a space in the path is fine.
  env.CARGO_ENCODED_RUSTFLAGS = ['--remap-path-prefix', `${os.homedir()}=~`].join('\x1f');
}

// Run build
try {
  const command = ['npx tauri build', ...tauriArgs].join(' ');
  console.log(`[Build] ${command}`);
  execSync(command, { stdio: 'inherit', cwd: rootDir, env });
  console.log(`[Build Success] Built ${isAlpha ? 'Alpha' : 'Normal'} package.`);
} catch (err) {
  console.error('[Build Failure] Tauri build command failed:', err);
  process.exit(1);
}
