// Writes out the uninstaller embedded in an NSIS "uninstaller-only" build:
//   node nsis-uninstaller.cjs <installer.exe> <uninstaller.exe>
//
// electron-builder normally gets the uninstaller by running that build under wine,
// which can't run x86 programs on an ARM machine. NSIS stores the uninstaller's data
// as one (zlib) block of the installer, so it can be read out instead: the uninstaller
// is the installer's own stub followed by that block.
//
// electron-builder has a reader like this, but it only accepts the section layout of
// its own NSIS 3.0.4 stubs. This one finds the NSIS data the way the stub itself does:
// by looking for its signature on each 512-byte boundary.
"use strict";
const fs = require("node:fs");
const zlib = require("node:zlib");

const [installerPath, uninstallerPath] = process.argv.slice(2);
if (!installerPath || !uninstallerPath) {
  console.error("usage: nsis-uninstaller.cjs <installer.exe> <uninstaller.exe>");
  process.exit(2);
}

// firstheader: flags (4 bytes), then 0xDEADBEEF "NullsoftInst", header size, data size.
const signature = Buffer.from([0xef, 0xbe, 0xad, 0xde, ...Buffer.from("NullsoftInst")]);
const hasSignature = (buf, at) => buf.length >= at + 4 + signature.length && buf.subarray(at + 4, at + 4 + signature.length).equals(signature);

const installer = fs.readFileSync(installerPath);
let offset = -1;
for (let at = 512; at < installer.length; at += 512) {
  if (hasSignature(installer, at)) { offset = at; break; }
}
if (offset < 0) throw new Error(`No NSIS data in ${installerPath}`);

const data = installer.subarray(offset);
const dataSize = data.readUInt32LE(4 + signature.length + 4);
if (dataSize !== data.length) throw new Error(`NSIS data size ${dataSize} doesn't match the ${data.length} bytes found`);

// After the 28-byte firstheader come the blocks, each prefixed by its size
// (high bit set when compressed). The uninstaller's block starts with its own firstheader.
let uninstallerData = null;
for (let pos = 28; pos + 4 <= data.length;) {
  const word = data.readUInt32LE(pos);
  const size = word & 0x7fffffff;
  pos += 4;
  if (size === 0 || pos + size > data.length) break;
  let block = data.subarray(pos, pos + size);
  pos += size;
  if (word & 0x80000000) {
    try { block = zlib.inflateRawSync(block); } catch { continue; }
  }
  if (hasSignature(block, 0)) {
    if (uninstallerData) throw new Error("More than one uninstaller block");
    uninstallerData = block;
  }
}
if (!uninstallerData) throw new Error("Uninstaller block not found");

fs.writeFileSync(uninstallerPath, Buffer.concat([installer.subarray(0, offset), uninstallerData]));
