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

function readRecord(text, from) {
  let out = "";
  let i = from;
  let quote = null;
  while (i < text.length) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      out += c;
      i++;
      continue;
    }
    if (quote === '"') {
      if (c === "\\" && i + 1 < text.length) {
        out += c + text[i + 1];
        i += 2;
        continue;
      }
      if (c === '"') quote = null;
      out += c;
      i++;
      continue;
    }
    if (c === "\\" && text[i + 1] === "\n") {
      i += 2;
      continue;
    }
    if (c === "\\" && i + 1 < text.length) {
      out += c + text[i + 1];
      i += 2;
      continue;
    }
    if (c === "#" && (out.length === 0 || /\s/.test(out[out.length - 1]))) {
      const nl = text.indexOf("\n", i);
      return { text: out, end: nl < 0 ? text.length : nl };
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === "\n") return { text: out, end: i };
    out += c;
    i++;
  }
  return { text: out, end: i };
}

export function parseAliases(text) {
  const aliases = {};
  let i = 0;
  while (i < text.length) {
    const record = readRecord(text, i);
    i = record.end + 1;
    const m = ALIAS_HEAD.exec(record.text);
    if (!m) continue;
    const value = unquoteWord(m[2]);
    if (value !== null) aliases[m[1]] = value;
  }
  return aliases;
}
