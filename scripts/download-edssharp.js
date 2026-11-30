// Downloads the EDSSharp converter binary from the CANopenEditor releases when it is missing.
// Runs before `npm run electron:dev` / `npm run electron:start` (see package.json).
const { execFileSync } = require('child_process');
const fs = require('fs');
const https = require('https');
const os = require('os');
const path = require('path');

const RELEASES = 'https://github.com/protronic/CANopenEditor/releases/latest/download';

const targets = {
  linux: { archive: 'EDSSharp-linux-x64.tar.gz', binaryName: 'EDSSharp', dest: path.join('bin', 'linux', 'EDSSharp') },
  win32: { archive: 'EDSSharp-win-x64.zip', binaryName: 'EDSSharp.exe', dest: path.join('bin', 'win', 'EDSSharp.exe') },
};

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const request = (u) => {
      https.get(u, { headers: { 'User-Agent': 'canopen-editor-web' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          request(res.headers.location);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode} for ${u}`));
          return;
        }
        const file = fs.createWriteStream(dest);
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
        file.on('error', reject);
      }).on('error', reject);
    };
    request(url);
  });
}

function findBinary(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findBinary(full, name);
      if (found) return found;
    } else if (entry.name === name) {
      return full;
    }
  }
  return null;
}

async function main() {
  const target = targets[process.platform];
  if (!target) {
    return; // no converter binary for this platform (e.g. macOS)
  }
  const root = path.join(__dirname, '..');
  const destPath = path.join(root, target.dest);
  if (fs.existsSync(destPath)) {
    return; // already present
  }

  const url = `${RELEASES}/${target.archive}`;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edssharp-'));
  const archivePath = path.join(workDir, target.archive);
  try {
    console.log(`Downloading ${url}`);
    await download(url, archivePath);
    // GNU tar handles .tar.gz, Windows 10+ ships bsdtar as tar.exe which also handles .zip
    execFileSync('tar', ['-xf', archivePath, '-C', workDir], { stdio: 'inherit' });
    const binary = findBinary(workDir, target.binaryName);
    if (!binary) {
      throw new Error(`"${target.binaryName}" not found in ${target.archive}`);
    }
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(binary, destPath);
    if (process.platform !== 'win32') {
      fs.chmodSync(destPath, 0o755);
    }
    console.log(`Installed ${target.dest}`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`EDSSharp download failed: ${err.message}`);
  process.exitCode = 1;
});
