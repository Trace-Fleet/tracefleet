// Parse `alias name='command'` / `alias name="command"` lines from shell rc text.
const ALIAS_LINE = /^\s*alias\s+([A-Za-z0-9_.:-]+)=(?:'([^']*)'|"([^"]*)"|(\S+))\s*$/;

export function parseAliases(text) {
  const aliases = {};
  for (const line of text.split("\n")) {
    const m = ALIAS_LINE.exec(line);
    if (m) aliases[m[1]] = m[2] ?? m[3] ?? m[4];
  }
  return aliases;
}
