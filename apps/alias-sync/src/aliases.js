// Parse `alias name=value` lines from shell rc text or `alias` output.
// Values follow bash word quoting: '...', "...", \x escapes and bare text, concatenated
// (bash prints a quote inside an alias as '\'' ).
// Inside double quotes, bash removes a backslash only before $, `, ", \, or a newline.
const ALIAS_HEAD = /^\s*alias\s+([^=\s]+)=(.*)$/s;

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
        if (s[j] === "\\" && j + 1 < s.length) {
          const next = s[j + 1];
          if (next === "$" || next === "`" || next === '"' || next === "\\" || next === "\n") {
            if (next !== "\n") out += next;
            j += 2;
            continue;
          }
        }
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

// Newlines inside quotes stay in the record so a backslash-newline can be removed.
function nextRecordEnd(text, from) {
  let i = from;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      i++;
      continue;
    }
    if (quote === '"') {
      if (c === "\\" && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (c === '"') quote = null;
      i++;
      continue;
    }
    if (c === "'") {
      quote = "'";
      i++;
      continue;
    }
    if (c === '"') {
      quote = '"';
      i++;
      continue;
    }
    if (c === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (c === "\n") return i;
    i++;
  }
  return i;
}

export function parseAliases(text) {
  const aliases = {};
  let i = 0;
  while (i < text.length) {
    const end = nextRecordEnd(text, i);
    const record = text.slice(i, end);
    i = end + 1;
    const m = ALIAS_HEAD.exec(record);
    if (!m) continue;
    const value = unquoteWord(m[2]);
    if (value !== null) aliases[m[1]] = value;
  }
  return aliases;
}
