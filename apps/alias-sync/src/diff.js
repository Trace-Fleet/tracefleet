// Compare a repo master alias map against a live alias map. Report only.
export function diffAliases(master, live) {
  const missing = [];
  const extra = [];
  const changed = [];
  for (const name of Object.keys(master).sort()) {
    if (!(name in live)) missing.push(name);
    else if (master[name] !== live[name]) {
      changed.push({ name, master: master[name], live: live[name] });
    }
  }
  for (const name of Object.keys(live).sort()) {
    if (!(name in master)) extra.push(name);
  }
  return {
    missing,
    extra,
    changed,
    inSync: missing.length === 0 && extra.length === 0 && changed.length === 0,
    count: Object.keys(master).length,
  };
}

export function formatDiff(result) {
  if (result.inSync) return `in sync (${result.count} aliases)`;
  const lines = [
    `drift: ${result.missing.length} missing, ${result.extra.length} extra, ${result.changed.length} changed`,
    "",
  ];
  if (result.missing.length) {
    lines.push("missing (in master, not live):");
    for (const name of result.missing) lines.push(`  ${name}`);
    lines.push("");
  }
  if (result.extra.length) {
    lines.push("extra (in live, not master):");
    for (const name of result.extra) lines.push(`  ${name}`);
    lines.push("");
  }
  if (result.changed.length) {
    lines.push("changed:");
    for (const item of result.changed) {
      lines.push(`  ${item.name}`);
      lines.push(`    master: ${item.master}`);
      lines.push(`    live:   ${item.live}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}
