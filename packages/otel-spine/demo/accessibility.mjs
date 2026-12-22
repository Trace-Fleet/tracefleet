function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

export const STORAGE_KEY = "tracefleet.accessibility.v1";

export const THEMES = deepFreeze(["dark", "light"]);

export const PALETTE_NAMES = deepFreeze(["default", "colorblind", "high-contrast"]);

export const TEXT_SCALES = deepFreeze({ normal: 1, large: 1.15, xlarge: 1.3 });

export const DEFAULTS = deepFreeze({
  theme: "dark",
  palette: "default",
  textScale: "normal",
  strongBorders: false,
  enhancedFocus: false,
  calmMotion: false,
});

export const PALETTES = deepFreeze({
  dark: {
    default: {
      bg: "#121510",
      panel: "#1c2118",
      field: "#10140e",
      line: "#3a4234",
      control: "#6a7264",
      text: "#e7ecdf",
      muted: "#a3ac9a",
      ok: "#b6d98a",
      run: "#e6c15a",
      err: "#f0a090",
      cancel: "#d4a8e8",
      idle: "#a3ac9a",
      accent: "#d6f25c",
      buttonBg: "#d6f25c",
      buttonText: "#1a2108",
      providerBg: "#3a2a14",
      providerText: "#f0cc6a",
      localBg: "#2a2420",
      localText: "#e7ecdf",
      focus: "#d6f25c",
    },
    colorblind: {
      bg: "#121417",
      panel: "#1b1e23",
      field: "#0f1114",
      line: "#3a4049",
      control: "#686e75",
      text: "#eceff3",
      muted: "#a8afba",
      ok: "#2d9cfb",
      run: "#f6a404",
      err: "#f77548",
      cancel: "#eaa3e7",
      idle: "#a0a1a3",
      accent: "#f0e442",
      buttonBg: "#f0e442",
      buttonText: "#1b1e23",
      providerBg: "#33270a",
      providerText: "#f5c15a",
      localBg: "#2a2030",
      localText: "#eceff3",
      focus: "#f0e442",
    },
    "high-contrast": {
      bg: "#000000",
      panel: "#0a0a0a",
      field: "#000000",
      line: "#9a9a9a",
      control: "#9a9a9a",
      text: "#ffffff",
      muted: "#d6d6d6",
      ok: "#5cff8a",
      run: "#ffd400",
      err: "#ff7070",
      cancel: "#ff8cff",
      idle: "#d6d6d6",
      accent: "#ffff00",
      buttonBg: "#ffff00",
      buttonText: "#000000",
      providerBg: "#2b1d00",
      providerText: "#ffd400",
      localBg: "#1a1a1a",
      localText: "#ffffff",
      focus: "#ffff00",
    },
  },
  light: {
    default: {
      bg: "#f6f7f2",
      panel: "#ffffff",
      field: "#f1f3ec",
      line: "#c3cab8",
      control: "#82897a",
      text: "#1d2318",
      muted: "#555e4d",
      ok: "#2f6b1f",
      run: "#7a5500",
      err: "#b3261e",
      cancel: "#7b3f8f",
      idle: "#5a6352",
      accent: "#4a5e0a",
      buttonBg: "#4a5e0a",
      buttonText: "#ffffff",
      providerBg: "#fbefd9",
      providerText: "#5c3d00",
      localBg: "#f1ebe6",
      localText: "#1d2318",
      focus: "#4a5e0a",
    },
    colorblind: {
      bg: "#f7f7f5",
      panel: "#ffffff",
      field: "#f0f1f3",
      line: "#c0c5cd",
      control: "#81858c",
      text: "#1a1d21",
      muted: "#535965",
      ok: "#1163a6",
      run: "#936305",
      err: "#9c1f1f",
      cancel: "#6a215c",
      idle: "#5a5d63",
      accent: "#00577f",
      buttonBg: "#0067a8",
      buttonText: "#ffffff",
      providerBg: "#fdf0d8",
      providerText: "#6b4500",
      localBg: "#f3eaf1",
      localText: "#1a1d21",
      focus: "#0067a8",
    },
    "high-contrast": {
      bg: "#ffffff",
      panel: "#fafafa",
      field: "#ffffff",
      line: "#4a4a4a",
      control: "#4a4a4a",
      text: "#000000",
      muted: "#2e2e2e",
      ok: "#00602a",
      run: "#6b4400",
      err: "#a50000",
      cancel: "#6a0f8a",
      idle: "#333333",
      accent: "#0030b0",
      buttonBg: "#0030b0",
      buttonText: "#ffffff",
      providerBg: "#fff1cc",
      providerText: "#4a2f00",
      localBg: "#eeeeee",
      localText: "#000000",
      focus: "#0030b0",
    },
  },
});

export const STATUS = deepFreeze({
  ok: { token: "ok", glyph: "✓", label: "OK" },
  running: { token: "run", glyph: "▲", label: "Running" },
  error: { token: "err", glyph: "✕", label: "Error" },
  cancelled: { token: "cancel", glyph: "⊘", label: "Cancelled" },
  idle: { token: "idle", glyph: "○", label: "Idle" },
});

export const NOTICES = deepFreeze({
  bounds: { glyph: "◷", label: "Memory window", token: "run" },
});

export const FLAGS = deepFreeze({
  provider: { glyph: "⚠", label: "Provider degradation", bg: "providerBg", fg: "providerText" },
  local: { glyph: "◆", label: "Likely local bug", bg: "localBg", fg: "localText" },
});

const TEXT = 4.5;
const NON_TEXT = 3;

export const CONTRAST_PAIRS = deepFreeze([
  ["text", "bg", TEXT],
  ["text", "panel", TEXT],
  ["text", "field", TEXT],
  ["muted", "bg", TEXT],
  ["muted", "panel", TEXT],
  ...Object.values(STATUS).flatMap(({ token }) => [
    [token, "bg", TEXT],
    [token, "panel", TEXT],
  ]),
  ["accent", "bg", TEXT],
  ["accent", "panel", TEXT],
  ["buttonText", "buttonBg", TEXT],
  ["buttonBg", "panel", NON_TEXT],
  ["control", "bg", NON_TEXT],
  ["control", "panel", NON_TEXT],
  ["control", "field", NON_TEXT],
  ...Object.values(FLAGS).map(({ fg, bg }) => [fg, bg, TEXT]),
  ["focus", "bg", NON_TEXT],
  ["focus", "panel", NON_TEXT],
]);

const STATUS_ALIASES = deepFreeze({
  ok: "ok",
  done: "ok",
  running: "running",
  error: "error",
  cancelled: "cancelled",
  idle: "idle",
});

export function statusKey(raw) {
  return typeof raw === "string" && Object.hasOwn(STATUS_ALIASES, raw) ? STATUS_ALIASES[raw] : "idle";
}

export function tokenProperty(token) {
  return `--${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

function channel(value) {
  const unit = value / 255;
  return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) throw new TypeError(`expected #rrggbb, got ${hex}`);
  const [red, green, blue] = match.slice(1).map((part) => channel(parseInt(part, 16)));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(a, b) {
  const [light, dark] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const CHOICES = deepFreeze({
  theme: (value) => THEMES.includes(value),
  palette: (value) => PALETTE_NAMES.includes(value),
  textScale: (value) => typeof value === "string" && Object.hasOwn(TEXT_SCALES, value),
  strongBorders: (value) => typeof value === "boolean",
  enhancedFocus: (value) => typeof value === "boolean",
  calmMotion: (value) => typeof value === "boolean",
});

export function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const settings = {};
  for (const [key, valid] of Object.entries(CHOICES)) {
    const value = Object.hasOwn(source, key) ? source[key] : undefined;
    settings[key] = valid(value) ? value : DEFAULTS[key];
  }
  return settings;
}

export function loadSettings(storage) {
  try {
    return normalizeSettings(JSON.parse(storage.getItem(STORAGE_KEY)));
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(storage, settings) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(normalizeSettings(settings)));
    return true;
  } catch {
    return false;
  }
}

export function applySettings(root, raw) {
  const settings = normalizeSettings(raw);
  const palette = PALETTES[settings.theme][settings.palette];
  root.dataset.theme = settings.theme;
  root.dataset.palette = settings.palette;
  root.dataset.textScale = settings.textScale;
  root.dataset.borders = settings.strongBorders ? "strong" : "normal";
  root.dataset.focus = settings.enhancedFocus ? "enhanced" : "normal";
  root.dataset.motion = settings.calmMotion ? "calm" : "normal";
  for (const [token, value] of Object.entries(palette)) root.style.setProperty(tokenProperty(token), value);
  root.style.setProperty("--scale", String(TEXT_SCALES[settings.textScale]));
  root.style.setProperty("color-scheme", settings.theme);
  return settings;
}

export function defaultStyle() {
  const palette = PALETTES[DEFAULTS.theme][DEFAULTS.palette];
  const tokens = Object.entries(palette).map(([token, value]) => `${tokenProperty(token)}: ${value};`);
  return `:root { color-scheme: ${DEFAULTS.theme}; --scale: ${TEXT_SCALES[DEFAULTS.textScale]}; ${tokens.join(" ")} }`;
}

export function browserStorage(scope) {
  try {
    return scope.localStorage;
  } catch {
    return null;
  }
}
