#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// The product-factory command. It checks the Node.js version before loading
// anything else, using only syntax that old versions can read, so an
// unsupported version names the supported ones instead of failing to parse.
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

var packageFile = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");
var range = (JSON.parse(readFileSync(packageFile, "utf8")).engines || {}).node || "";
var problem = nodeVersionProblem(process.versions.node, range);

if (problem) {
  process.stderr.write(problem + "\n");
  process.exitCode = 1;
} else {
  import("../dist/product-tools/src/cli/product-factory.js").then(
    function (entry) {
      return entry.runProductFactory(process.argv.slice(2)).then(function (code) {
        process.exitCode = code;
      });
    },
    function (error) {
      process.stderr.write((error && error.message ? error.message : String(error)) + "\n");
      process.exitCode = 1;
    },
  );
}

/** A message if the version is outside a ">=major[.minor[.patch]]" range, otherwise null. */
function nodeVersionProblem(version, supported) {
  var match = /^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(supported.trim());
  if (!match) {
    return null;
  }
  var wanted = [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
  var actual = version.split(".").map(Number);
  for (var index = 0; index < 3; index += 1) {
    if ((actual[index] || 0) !== wanted[index]) {
      return (actual[index] || 0) > wanted[index]
        ? null
        : "Product Factory needs Node.js " + supported + ", but this is Node.js " + version + ". Install a supported version of Node.js and try again.";
    }
  }
  return null;
}
