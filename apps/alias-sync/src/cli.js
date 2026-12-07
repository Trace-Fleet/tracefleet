#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { parseAliases } from "./aliases.js";
import { diffAliases, formatDiff } from "./diff.js";

const defaultMaster = join(dirname(fileURLToPath(import.meta.url)), "..", "aliases.master");
const [cmd, ...args] = process.argv.slice(2);

function usage() {
  console.error("usage: alias-sync <hello|list <rc-file>|diff [--master <file>] [--live <file>]>");
  process.exit(2);
}

function parseDiffArgs(argv) {
  let master = defaultMaster;
  let livePath = null;
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--master" || flag === "--live") {
      const value = argv[i + 1];
      if (!value) usage();
      i += 1;
      if (flag === "--master") master = value;
      else livePath = value;
    } else {
      usage();
    }
  }
  return { master, livePath };
}

function readLive(livePath) {
  if (livePath) {
    try {
      return readFileSync(livePath, "utf8");
    } catch {
      console.error(`alias-sync: cannot read live file: ${livePath}`);
      process.exit(2);
    }
  }
  const result = spawnSync("bash", ["-ic", "alias"], { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    console.error("alias-sync: failed to capture live aliases from bash -ic 'alias'");
    if (result.stderr) console.error(result.stderr.trimEnd());
    process.exit(2);
  }
  return result.stdout;
}

switch (cmd) {
  case "hello":
    console.log("hello from alias-sync");
    break;
  case "list": {
    if (!args[0]) usage();
    console.log(JSON.stringify(parseAliases(readFileSync(args[0], "utf8"))));
    break;
  }
  case "diff": {
    const { master, livePath } = parseDiffArgs(args);
    let masterText;
    try {
      masterText = readFileSync(master, "utf8");
    } catch {
      console.error(`alias-sync: cannot read master file: ${master}`);
      process.exit(2);
    }
    const report = diffAliases(parseAliases(masterText), parseAliases(readLive(livePath)));
    console.log(formatDiff(report));
    process.exit(report.inSync ? 0 : 1);
  }
  default:
    usage();
}
