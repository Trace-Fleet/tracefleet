// Parse `alias name=value` lines from shell rc text or `alias` output.
// Values follow bash word quoting: '...', "...", \x escapes and bare text, concatenated
// (bash prints a quote inside an alias as '\'' ).
const ALIAS_HEAD = /^\s*alias\s+([^=\s]+)=(.*)$/;

function unquoteWord(s) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) return null;
      out += s.slice(i + 1, end);
      i = end + 1;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== '"') {
        if (s[j] === "\\" && j + 1 < s.length) j++;
        out += s[j];
        j++;
      }
      if (j >= s.length) return null;
      i = j + 1;
    } else if (ch === "\\" && i + 1 < s.length) {
      out += s[i + 1];
      i += 2;
    } else if (/\s/.test(ch)) {
      return s.slice(i).trim() === "" || s.slice(i).trim().startsWith("#") ? out : null;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

export function parseAliases(text) {
  const aliases = {};
  for (const line of text.split("\n")) {
    const m = ALIAS_HEAD.exec(line);
    if (!m) continue;
    const value = unquoteWord(m[2]);
    if (value !== null) aliases[m[1]] = value;
  }
  return aliases;
}
