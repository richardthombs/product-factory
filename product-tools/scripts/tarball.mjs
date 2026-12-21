// SPDX-License-Identifier: GPL-3.0-or-later
// Reads npm's packed packages (.tgz) without the tar program, whose versions
// differ between systems: under Git for Windows' shell, GNU tar takes the C: of a
// Windows path for a remote host.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const BLOCK = 512;

/** Each entry of a gzipped tar archive: its path, its raw blocks (headers and data), and its data. */
export function tarEntries(tgz) {
  const tar = gunzipSync(tgz);
  const entries = [];
  let pending = [];
  let longName;
  for (let offset = 0; offset + BLOCK <= tar.length; ) {
    const header = tar.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) {
      break;
    }
    const text = (start, length) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(text(124, 12).trim() || "0", 8);
    const type = text(156, 1);
    const end = offset + BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    const data = tar.subarray(offset + BLOCK, offset + BLOCK + size);
    const raw = tar.subarray(offset, end);
    offset = end;
    // A pax or GNU long-name header describes the entry after it.
    if (type === "x" || type === "L") {
      pending.push(raw);
      longName = type === "L" ? data.toString("utf8").replace(/\0.*$/s, "") : (/(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString("utf8"))?.[1] ?? longName);
      continue;
    }
    if (type === "g") {
      continue;
    }
    const prefix = text(345, 155);
    const name = longName ?? (prefix ? `${prefix}/${text(0, 100)}` : text(0, 100));
    entries.push({ name, raw: [...pending, raw], data });
    pending = [];
    longName = undefined;
  }
  return entries;
}

/** The text of one file in a gzipped tar archive, or undefined. */
export function readTarFile(tgz, name) {
  return tarEntries(tgz).find((entry) => entry.name === name)?.data.toString("utf8");
}

/** Writes every file of a gzipped tar archive into a folder, dropping the first part of each path, such as package/. */
export function extractTar(tgz, folder) {
  for (const entry of tarEntries(tgz)) {
    const relative = entry.name.split("/").slice(1).join("/");
    if (!relative || entry.name.endsWith("/")) {
      continue;
    }
    const target = path.resolve(folder, relative);
    if (!target.startsWith(path.resolve(folder) + path.sep)) {
      throw new Error(`The archive entry ${entry.name} would be written outside ${folder}`);
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, entry.data);
  }
}

/** The archive without the entries a test rejects, otherwise byte for byte as it was. */
export function filterTar(tgz, keep) {
  const blocks = tarEntries(tgz)
    .filter((entry) => keep(entry.name))
    .flatMap((entry) => entry.raw);
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(BLOCK * 2)]));
}
