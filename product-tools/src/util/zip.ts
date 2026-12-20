// SPDX-License-Identifier: GPL-3.0-or-later
import { crc32, inflateRawSync } from "node:zlib";

export type ZipEntry = { name: string; data: Buffer };

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

/**
 * Reads the files in a zip archive, such as a GitHub Actions artifact. Handles
 * stored and deflated entries, which is what artifact archives use; folders
 * are skipped. Throws if the archive is damaged or a file fails its checksum.
 */
export function readZipEntries(archive: Buffer): ZipEntry[] {
  const end = findEndOfCentralDirectory(archive);
  const count = archive.readUInt16LE(end + 10);
  let offset = archive.readUInt32LE(end + 16);
  const entries: ZipEntry[] = [];

  for (let index = 0; index < count; index += 1) {
    if (archive.readUInt32LE(offset) !== CENTRAL_DIRECTORY_ENTRY) {
      throw new Error("The zip archive is damaged: a central directory entry is missing.");
    }
    const method = archive.readUInt16LE(offset + 10);
    const expectedCrc = archive.readUInt32LE(offset + 16);
    const compressedSize = archive.readUInt32LE(offset + 20);
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const localHeader = archive.readUInt32LE(offset + 42);
    const name = archive.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) {
      continue;
    }
    if (archive.readUInt32LE(localHeader) !== LOCAL_FILE_HEADER) {
      throw new Error(`The zip archive is damaged: the entry for ${name} is missing.`);
    }
    const dataStart = localHeader + 30 + archive.readUInt16LE(localHeader + 26) + archive.readUInt16LE(localHeader + 28);
    const compressed = archive.subarray(dataStart, dataStart + compressedSize);

    let data: Buffer;
    if (method === STORED) {
      data = Buffer.from(compressed);
    } else if (method === DEFLATED) {
      data = inflateRawSync(compressed);
    } else {
      throw new Error(`The zip archive entry ${name} uses compression method ${method}, which is not supported.`);
    }
    if (crc32(data) !== expectedCrc) {
      throw new Error(`The zip archive entry ${name} is damaged: its checksum does not match.`);
    }
    entries.push({ name, data });
  }
  return entries;
}

function findEndOfCentralDirectory(archive: Buffer): number {
  // The record is 22 bytes plus a comment of up to 65535 bytes, at the very end.
  const earliest = Math.max(0, archive.length - 22 - 0xffff);
  for (let offset = archive.length - 22; offset >= earliest; offset -= 1) {
    if (archive.readUInt32LE(offset) === END_OF_CENTRAL_DIRECTORY) {
      return offset;
    }
  }
  throw new Error("The file is not a zip archive.");
}
