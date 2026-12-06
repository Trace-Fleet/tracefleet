#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseAliases } from "./aliases.js";

const [cmd, ...args] = process.argv.slice(2);

switch (cmd) {
  case "hello":
    console.log("hello from alias-sync");
    break;
  case "list": {
    if (!args[0]) {
      console.error("usage: alias-sync list <rc-file>");
      process.exit(2);
    }
    console.log(JSON.stringify(parseAliases(readFileSync(args[0], "utf8"))));
    break;
  }
  default:
    console.error("usage: alias-sync <hello|list <rc-file>>");
    process.exit(2);
}
