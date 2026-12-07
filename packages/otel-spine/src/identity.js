const IDENTITY_KEYS = new Set([
  ["user", "email"].join("."),
  ["team", "id"].join("."),
  ["user", "id"].join("."),
]);

export function publicAttributes(attributes) {
  const out = {};
  if (!attributes || typeof attributes !== "object") return out;
  for (const [key, value] of Object.entries(attributes)) {
    if (IDENTITY_KEYS.has(key) || value === undefined) continue;
    out[key] = value;
  }
  return out;
}
