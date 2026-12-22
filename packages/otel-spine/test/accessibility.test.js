import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONTRAST_PAIRS,
  DEFAULTS,
  NOTICES,
  FLAGS,
  PALETTE_NAMES,
  PALETTES,
  STATUS,
  STORAGE_KEY,
  TEXT_SCALES,
  THEMES,
  applySettings,
  contrastRatio,
  defaultStyle,
  loadSettings,
  normalizeSettings,
  relativeLuminance,
  saveSettings,
  statusKey,
} from "../demo/accessibility.mjs";

const TOKENS = [
  "bg", "panel", "field", "line", "control", "text", "muted", "ok", "run", "err", "cancel", "idle",
  "accent", "buttonBg", "buttonText", "providerBg", "providerText", "localBg", "localText", "focus",
];

function combos() {
  return THEMES.flatMap((theme) => PALETTE_NAMES.map((name) => [theme, name, PALETTES[theme][name]]));
}

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

function fakeRoot() {
  const props = new Map();
  return {
    dataset: {},
    props,
    style: { setProperty: (key, value) => props.set(key, value) },
  };
}

test("contrastRatio matches the WCAG reference values", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("#ffffff", "#000000"), 21);
  assert.equal(contrastRatio("#777777", "#777777"), 1);
  assert.equal(contrastRatio("#123456", "#abcdef"), contrastRatio("#abcdef", "#123456"));
  assert.equal(relativeLuminance("#ffffff"), 1);
  assert.equal(relativeLuminance("#000000"), 0);
  assert.ok(Math.abs(contrastRatio("#767676", "#ffffff") - 4.54) < 0.01);
  assert.throws(() => relativeLuminance("red"));
});

test("there are exactly six theme and palette combinations", () => {
  assert.deepEqual([...THEMES], ["dark", "light"]);
  assert.deepEqual([...PALETTE_NAMES], ["default", "colorblind", "high-contrast"]);
  assert.equal(combos().length, 6);
  for (const theme of THEMES) assert.deepEqual(Object.keys(PALETTES[theme]).sort(), [...PALETTE_NAMES].sort());
});

test("every palette defines the same hex tokens", () => {
  for (const [theme, name, palette] of combos()) {
    assert.deepEqual(Object.keys(palette).sort(), [...TOKENS].sort(), `${theme}/${name} token set`);
    for (const [token, value] of Object.entries(palette)) {
      assert.match(value, /^#[0-9a-f]{6}$/i, `${theme}/${name} ${token}`);
    }
  }
});

test("every palette meets every contrast minimum", () => {
  for (const [theme, name, palette] of combos()) {
    for (const [fg, bg, min] of CONTRAST_PAIRS) {
      const ratio = contrastRatio(palette[fg], palette[bg]);
      assert.ok(ratio >= min, `${theme}/${name}: ${fg} on ${bg} is ${ratio.toFixed(2)}, needs ${min}`);
    }
  }
});

test("contrast pairs cover every text and focus surface the page uses", () => {
  const required = [
    ["text", "bg", 4.5], ["text", "panel", 4.5], ["text", "field", 4.5],
    ["muted", "bg", 4.5], ["muted", "panel", 4.5],
    ...["ok", "run", "err", "cancel", "idle"].flatMap((token) => [[token, "bg", 4.5], [token, "panel", 4.5]]),
    ["accent", "bg", 4.5], ["accent", "panel", 4.5],
    ["buttonText", "buttonBg", 4.5],
    ["providerText", "providerBg", 4.5],
    ["localText", "localBg", 4.5],
    ["focus", "bg", 3], ["focus", "panel", 3],
    ["buttonBg", "panel", 3],
    ["control", "bg", 3], ["control", "panel", 3], ["control", "field", 3],
  ];
  for (const [fg, bg, min] of required) {
    const found = CONTRAST_PAIRS.find(([a, b]) => a === fg && b === bg);
    assert.ok(found, `missing pair ${fg} on ${bg}`);
    assert.ok(found[2] >= min, `${fg} on ${bg} minimum ${found[2]} is below ${min}`);
  }
  for (const [fg, bg] of CONTRAST_PAIRS) {
    assert.ok(TOKENS.includes(fg) && TOKENS.includes(bg), `unknown token in ${fg}/${bg}`);
  }
});

test("statuses carry distinct glyphs and labels and a palette token", () => {
  assert.deepEqual(Object.keys(STATUS).sort(), ["cancelled", "error", "idle", "ok", "running"]);
  const entries = Object.values(STATUS);
  const glyphs = entries.map((entry) => entry.glyph);
  const labels = entries.map((entry) => entry.label);
  for (const glyph of glyphs) assert.ok(glyph.trim().length > 0);
  for (const label of labels) assert.ok(label.trim().length > 0);
  assert.equal(new Set(glyphs).size, glyphs.length);
  assert.equal(new Set(labels).size, labels.length);
  for (const [theme, name, palette] of combos()) {
    for (const [key, entry] of Object.entries(STATUS)) {
      assert.ok(Object.hasOwn(palette, entry.token), `${theme}/${name} lacks ${entry.token} for ${key}`);
    }
  }
});

test("degradation flags carry distinct glyphs and palette tokens", () => {
  assert.deepEqual(Object.keys(FLAGS).sort(), ["local", "provider"]);
  const glyphs = Object.values(FLAGS).map((flag) => flag.glyph);
  assert.equal(new Set(glyphs).size, glyphs.length);
  const statusGlyphs = new Set(Object.values(STATUS).map((entry) => entry.glyph));
  for (const flag of Object.values(FLAGS)) {
    assert.ok(flag.label.trim().length > 0);
    assert.equal(statusGlyphs.has(flag.glyph), false);
    assert.ok(TOKENS.includes(flag.bg) && TOKENS.includes(flag.fg));
  }
});

test("exported tables are frozen", () => {
  assert.throws(() => { PALETTES.dark.default.bg = "#ffffff"; });
  assert.throws(() => { STATUS.ok.glyph = "x"; });
  assert.throws(() => { DEFAULTS.theme = "light"; });
  assert.throws(() => { CONTRAST_PAIRS[0][2] = 1; });
  assert.throws(() => { TEXT_SCALES.large = 9; });
});

test("statusKey maps raw run and span statuses onto badge keys", () => {
  for (const key of Object.keys(STATUS)) assert.equal(statusKey(key), key);
  assert.equal(statusKey("done"), "ok");
  for (const raw of ["unset", undefined, null, "", "weird", "toString", "__proto__", 3]) {
    assert.equal(statusKey(raw), "idle", `statusKey(${String(raw)})`);
  }
});

test("normalizeSettings falls back per field and drops unknown keys", () => {
  for (const raw of [null, undefined, "x", 7, [], {}, ["dark"]]) {
    assert.deepEqual(normalizeSettings(raw), DEFAULTS);
  }
  const valid = { theme: "light", palette: "high-contrast", textScale: "xlarge", strongBorders: true, enhancedFocus: true, calmMotion: true };
  assert.deepEqual(normalizeSettings(valid), valid);
  assert.deepEqual(
    normalizeSettings({ theme: "light", palette: "neon", textScale: "huge", strongBorders: "true", enhancedFocus: 1, calmMotion: true, extra: "x" }),
    { ...DEFAULTS, theme: "light", calmMotion: true },
  );
  assert.equal(normalizeSettings({ textScale: "toString" }).textScale, "normal");
  const fresh = normalizeSettings({});
  fresh.theme = "light";
  assert.equal(DEFAULTS.theme, "dark");
  assert.notEqual(normalizeSettings({}), normalizeSettings({}));
});

test("settings round-trip through storage under the versioned key", () => {
  assert.equal(STORAGE_KEY, "tracefleet.accessibility.v1");
  const storage = fakeStorage();
  assert.deepEqual(loadSettings(storage), DEFAULTS);
  const chosen = { theme: "light", palette: "colorblind", textScale: "large", strongBorders: true, enhancedFocus: false, calmMotion: true };
  assert.equal(saveSettings(storage, { ...chosen, junk: 1 }), true);
  assert.deepEqual([...storage.map.keys()], ["tracefleet.accessibility.v1"]);
  assert.deepEqual(JSON.parse(storage.map.get(STORAGE_KEY)), chosen);
  assert.deepEqual(loadSettings(storage), chosen);
});

test("broken or missing storage falls back without throwing", () => {
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: "{not json" })), DEFAULTS);
  assert.deepEqual(loadSettings(fakeStorage({ [STORAGE_KEY]: JSON.stringify({ theme: "sepia", palette: "colorblind" }) })), { ...DEFAULTS, palette: "colorblind" });
  const throwing = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("quota"); } };
  assert.deepEqual(loadSettings(throwing), DEFAULTS);
  assert.equal(saveSettings(throwing, DEFAULTS), false);
  assert.deepEqual(loadSettings(null), DEFAULTS);
  assert.deepEqual(loadSettings(undefined), DEFAULTS);
  assert.equal(saveSettings(null, DEFAULTS), false);
  const loaded = loadSettings(null);
  loaded.theme = "light";
  assert.equal(DEFAULTS.theme, "dark");
});

test("applySettings writes data attributes, palette variables, scale, and color scheme", () => {
  const root = fakeRoot();
  applySettings(root, { theme: "light", palette: "high-contrast", textScale: "xlarge", strongBorders: true, enhancedFocus: true, calmMotion: true });
  assert.deepEqual(root.dataset, {
    theme: "light",
    palette: "high-contrast",
    textScale: "xlarge",
    borders: "strong",
    focus: "enhanced",
    motion: "calm",
  });
  assert.equal(root.props.get("--scale"), "1.3");
  assert.equal(root.props.get("color-scheme"), "light");
  const palette = PALETTES.light["high-contrast"];
  assert.equal(root.props.get("--bg"), palette.bg);
  assert.equal(root.props.get("--button-bg"), palette.buttonBg);
  assert.equal(root.props.get("--provider-text"), palette.providerText);
  assert.equal(root.props.get("--local-bg"), palette.localBg);
  for (const token of TOKENS) {
    const name = `--${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    assert.equal(root.props.get(name), palette[token], name);
  }

  const plain = fakeRoot();
  applySettings(plain, "garbage");
  assert.deepEqual(plain.dataset, { theme: "dark", palette: "default", textScale: "normal", borders: "normal", focus: "normal", motion: "normal" });
  assert.equal(plain.props.get("--scale"), "1");
  assert.equal(plain.props.get("color-scheme"), "dark");
  assert.equal(plain.props.get("--bg"), PALETTES.dark.default.bg);
});

const DICHROMACY = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

function linearRgb(hex) {
  return [1, 3, 5].map((at) => {
    const unit = parseInt(hex.slice(at, at + 2), 16) / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  });
}

function cieLab([red, green, blue]) {
  const x = (0.4124 * red + 0.3576 * green + 0.1805 * blue) / 0.95047;
  const y = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const z = (0.0193 * red + 0.1192 * green + 0.9505 * blue) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function seenAs(hex, matrix) {
  const rgb = linearRgb(hex);
  return cieLab(matrix.map((row) => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]))));
}

test("colorblind-safe status colors stay apart under simulated dichromacy", () => {
  const keys = Object.keys(STATUS);
  for (const theme of THEMES) {
    const palette = PALETTES[theme].colorblind;
    for (const [vision, matrix] of Object.entries(DICHROMACY)) {
      for (let i = 0; i < keys.length; i += 1) {
        for (let j = i + 1; j < keys.length; j += 1) {
          const a = seenAs(palette[STATUS[keys[i]].token], matrix);
          const b = seenAs(palette[STATUS[keys[j]].token], matrix);
          const distance = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
          assert.ok(distance >= 12, `${theme}/colorblind ${keys[i]} vs ${keys[j]} under ${vision}: deltaE ${distance.toFixed(1)}`);
        }
      }
    }
  }
});

test("notices name a glyph, a label, and a palette token", () => {
  for (const [name, notice] of Object.entries(NOTICES)) {
    assert.ok(notice.glyph.trim() && notice.label.trim(), name);
    assert.ok(TOKENS.includes(notice.token), name);
  }
});

test("defaultStyle declares every default palette token before the module runs", () => {
  const style = defaultStyle();
  assert.match(style, /color-scheme: dark;/);
  assert.match(style, /--scale: 1;/);
  for (const [token, value] of Object.entries(PALETTES.dark.default)) {
    const name = `--${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    assert.ok(style.includes(`${name}: ${value};`), `${name} missing`);
  }
});
