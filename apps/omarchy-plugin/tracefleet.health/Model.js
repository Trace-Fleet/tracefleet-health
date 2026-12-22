var ROLES = ["good", "warning", "urgent", "muted", "foreground"]
var MAX_TOOLTIP = 300
var MAX_PROVIDERS = 8
var MAX_DETAILS = 5
var MAX_WINDOWS = 5
var SPARK_POINTS = 12
var SHORT = 40
var LONG = 300
var CONTRAST_MIN = 4.5
var CARD_TINT = 0.045
var PILL_TINT = 0.16
var LIGHT_LUMINANCE = 0.179
var PREFERENCES_MAX = 16384
var PALETTES = ["default", "colorblind", "high-contrast"]
var TEXT_SCALES = [100, 115, 130]
var PREFERENCE_DEFAULTS = {
  version: 1,
  palette: "default",
  textScale: 100,
  strongBorders: false,
  focusRings: true,
  reducedMotion: false,
  autoHideWhenHealthy: false
}
var GLYPHS = {
  good: "\u2713",
  warning: "\u25B2",
  urgent: "\u25C6",
  unavailable: "\u25C7",
  muted: "\u25CB",
  foreground: "\u25A1"
}
var STATUS_WORDS = {
  good: "statusHealthy",
  warning: "statusWarning",
  urgent: "statusUrgent",
  muted: "statusIdle",
  foreground: "statusLearning"
}
var STATUS_PALETTES = {
  colorblind: {
    dark: { good: "#8FD3FF", warning: "#FFCF4D", urgent: "#FFB3E2", muted: "#C8C8C8" },
    light: { good: "#004F8C", warning: "#7A4E00", urgent: "#9C0060", muted: "#505050" }
  },
  "high-contrast": {
    dark: { good: "#C4F4FF", warning: "#FFEA8A", urgent: "#FFCCEF", muted: "#E0E0E0", text: "#FFFFFF" },
    light: { good: "#002B55", warning: "#4A2F00", urgent: "#66003D", muted: "#2B2B2B", text: "#000000" }
  }
}
var INK_ROLES = {
  good: ["good", "text"],
  warning: ["warning", "accent", "text"],
  urgent: ["urgent", "accent", "text"],
  muted: ["muted", "text"],
  foreground: ["text"]
}

function plain(value, max) {
  return String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, max)
}

function text(value, max) {
  return typeof value === "string" ? plain(value, max) : ""
}

function unavailable(error) {
  return {
    ok: false,
    error: error,
    demo: false,
    dot: { color: "urgent", hollow: true },
    severity: null,
    tooltip: "",
    title: "",
    summary: "",
    window: "",
    windows: [],
    providers: [],
    preference: null
  }
}

function list(value, max) {
  return Array.isArray(value) ? value.slice(0, max) : []
}

function measure(value) {
  return typeof value === "number" && isFinite(value) && value >= 0 ? value : null
}

function parseSpark(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.points)) return null
  var points = []
  for (var i = 0; i < SPARK_POINTS; i++) points.push(measure(raw.points[i]))
  var band = raw.band
  var low = band && typeof band === "object" ? measure(band.lowMs) : null
  var high = band && typeof band === "object" ? measure(band.highMs) : null
  return {
    points: points,
    band: low !== null && high !== null && low <= high ? { lowMs: low, highMs: high, label: text(band.label, SHORT) } : null
  }
}

function parseLearning(raw) {
  if (!raw || typeof raw !== "object") return null
  var seen = raw.seen
  var needed = raw.needed
  if (typeof seen !== "number" || typeof needed !== "number" || !(seen >= 0 && needed > 0 && seen <= 1e6 && needed <= 1e6)) return null
  return { seen: Math.floor(seen), needed: Math.floor(needed), text: text(raw.text, SHORT) }
}

function parseSeverity(raw) {
  return raw === "urgent" || raw === "warning" ? raw : null
}

function parseDetail(raw) {
  return {
    label: text(raw && raw.label, SHORT),
    severity: parseSeverity(raw && raw.severity),
    value: text(raw && raw.value, SHORT),
    help: text(raw && raw.help, LONG)
  }
}

function parseSwitchTo(raw) {
  var items = list(raw, MAX_PROVIDERS)
  var out = []
  for (var i = 0; i < items.length; i++) {
    var id = text(items[i] && items[i].id, SHORT)
    var name = text(items[i] && items[i].name, SHORT)
    if (id !== "" && name !== "") out.push({ id: id, name: name })
  }
  return out
}

function parsePreference(raw) {
  if (!raw || typeof raw !== "object") return null
  var provider = text(raw.provider, SHORT)
  if (provider === "" || raw.version !== 1) return null
  return {
    version: 1,
    provider: provider,
    from: raw.from === null ? null : text(raw.from, SHORT),
    setAt: text(raw.setAt, SHORT),
    source: text(raw.source, SHORT),
    reason: text(raw.reason, LONG)
  }
}

function parseCard(raw) {
  if (!raw || typeof raw !== "object") return null
  var dot = parseDot(raw.dot)
  if (!dot) return null
  return {
    id: text(raw.id, SHORT),
    name: text(raw.name, SHORT),
    maker: text(raw.maker, SHORT),
    model: text(raw.model, 80),
    moreModels: text(raw.moreModels, SHORT),
    state: text(raw.state, SHORT),
    pill: text(raw.pill, SHORT),
    dot: dot,
    severity: parseSeverity(raw.severity),
    open: raw.open === true,
    sentence: text(raw.sentence, LONG),
    spark: parseSpark(raw.spark),
    learning: parseLearning(raw.learning),
    details: list(raw.details, MAX_DETAILS).map(parseDetail),
    status: text(raw.status, LONG),
    statusSeverity: parseSeverity(raw.statusSeverity),
    hint: text(raw.hint, LONG),
    switchTo: parseSwitchTo(raw.switchTo)
  }
}

function parseDot(raw) {
  if (!raw || typeof raw !== "object" || ROLES.indexOf(raw.color) === -1 || typeof raw.hollow !== "boolean") return null
  return { color: raw.color, hollow: raw.hollow }
}

function parseStatus(raw) {
  var parsed
  try {
    parsed = JSON.parse(String(raw || "").trim())
  } catch (e) {
    return unavailable("status output is not JSON")
  }
  var dot = parsed && typeof parsed === "object" ? parseDot(parsed.dot) : null
  if (!dot) return unavailable("status output has no dot")
  var providers = []
  var cards = Array.isArray(parsed.providers) ? parsed.providers : []
  for (var i = 0; i < cards.length && providers.length < MAX_PROVIDERS; i++) {
    var card = parseCard(cards[i])
    if (card) providers.push(card)
  }
  return {
    ok: true,
    error: "",
    demo: parsed.demo === true,
    dot: dot,
    severity: parseSeverity(parsed.severity),
    tooltip: text(parsed.tooltip, MAX_TOOLTIP),
    title: text(parsed.title, SHORT),
    summary: text(parsed.summary, LONG),
    window: text(parsed.window, 8),
    windows: list(parsed.windows, MAX_WINDOWS).filter(function(w) { return typeof w === "string" }).map(function(w) { return plain(w, 8) }),
    providers: providers,
    preference: parsePreference(parsed.preference)
  }
}

function switchTarget(card) {
  if (!card || !card.switchTo || card.switchTo.length === 0) return null
  return card.switchTo[0]
}

function switchConfirmVisible(confirming) {
  return confirming === true
}

function switchErrorAfterExit(exitCode, stderrText, exitFallback) {
  if (exitCode === 0) return ""
  var text = String(stderrText || "").trim()
  return text !== "" ? text : String(exitFallback || "")
}

function glyph(dot) {
  if (dot.color === "urgent" && dot.hollow) return GLYPHS.unavailable
  return GLYPHS.hasOwnProperty(dot.color) ? GLYPHS[dot.color] : GLYPHS.muted
}

function statusWord(health) {
  if (!health.ok) return "statusUnavailable"
  return STATUS_WORDS.hasOwnProperty(health.dot.color) ? STATUS_WORDS[health.dot.color] : "statusIdle"
}

function parsePreferences(raw) {
  var source = String(raw || "")
  var out = Object.assign({}, PREFERENCE_DEFAULTS)
  if (source.length > PREFERENCES_MAX) return out
  var parsed
  try {
    parsed = JSON.parse(source)
  } catch (e) {
    return out
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out
  if (Object.prototype.hasOwnProperty.call(parsed, "version") && parsed.version !== 1) return out
  if (PALETTES.indexOf(parsed.palette) !== -1) out.palette = parsed.palette
  if (TEXT_SCALES.indexOf(parsed.textScale) !== -1) out.textScale = parsed.textScale
  var flags = ["strongBorders", "focusRings", "reducedMotion", "autoHideWhenHealthy"]
  for (var i = 0; i < flags.length; i++) {
    if (typeof parsed[flags[i]] === "boolean") out[flags[i]] = parsed[flags[i]]
  }
  return out
}

function guardedPreferences(raw, symlinked) {
  return parsePreferences(symlinked === false ? raw : "")
}

var NORMAL_EXIT = 0

function linkCheckSymlinked(exit) {
  if (!exit || exit.status !== NORMAL_EXIT) return null
  if (exit.code === 0) return true
  if (exit.code === 1) return false
  return null
}

var PREFERENCES_LOAD = { generation: 0, raw: "", pending: false, checking: null }

function preferencesStep(state, event) {
  var next = Object.assign({}, state)
  var apply = null
  var check = null
  if (event.type === "loaded") {
    next.generation = state.generation + 1
    next.raw = event.raw
    next.pending = true
  } else if (event.type === "failed") {
    next.generation = state.generation + 1
    next.raw = ""
    next.pending = false
    apply = { raw: "", symlinked: false }
  } else if (event.type === "checked") {
    if (state.checking === state.generation && state.pending) {
      apply = { raw: state.raw, symlinked: event.symlinked }
      next.pending = false
    }
    next.checking = null
  }
  if (next.pending && next.checking === null) {
    next.checking = next.generation
    check = next.generation
  }
  return { state: next, apply: apply, check: check }
}

function absolute(path) {
  return typeof path === "string" && path.charAt(0) === "/"
}

function preferencesPath(env) {
  var e = env || {}
  if (typeof e.TRACEFLEET_HEALTH_PREFERENCES_FILE === "string" && e.TRACEFLEET_HEALTH_PREFERENCES_FILE !== "") return e.TRACEFLEET_HEALTH_PREFERENCES_FILE
  var base = absolute(e.XDG_CONFIG_HOME) ? e.XDG_CONFIG_HOME : String(e.HOME || "") + "/.config"
  return base + "/tracefleet-health/preferences.json"
}

function isLight(hex) {
  var l = luminance(hex)
  return l !== null && l > LIGHT_LUMINANCE
}

function paletteFor(base, mode) {
  var modes = STATUS_PALETTES.hasOwnProperty(mode) ? STATUS_PALETTES[mode] : null
  if (!modes) return base
  var overrides = modes[isLight(base.popup) ? "light" : "dark"]
  return Object.assign({}, base, overrides)
}

function barVisible(health, prefs, popupOpen) {
  return !(prefs.autoHideWhenHealthy === true && health.ok === true && health.dot.color === "good" && popupOpen !== true)
}

function themeGreen(colorsToml) {
  var raw = String(colorsToml || "")
  var keys = ["green", "color2"]
  for (var i = 0; i < keys.length; i++) {
    var match = raw.match(new RegExp("^\\s*" + keys[i] + "\\s*=\\s*[\"']?(#[0-9A-Fa-f]{6})", "m"))
    if (match) return match[1]
  }
  return ""
}

function sparkGeometry(spark, width, height, pad) {
  var values = spark.points.filter(function(v) { return v !== null })
  if (values.length === 0) return null
  if (spark.band) values = values.concat([spark.band.lowMs, spark.band.highMs])
  var low = Math.min.apply(null, values)
  var high = Math.max.apply(null, values)
  if (high - low < 1) {
    low -= 1
    high += 1
  }
  function y(v) { return pad + (1 - (v - low) / (high - low)) * (height - 2 * pad) }
  function x(i) { return pad + i * (width - 2 * pad) / (spark.points.length - 1) }
  var lines = []
  var line = []
  for (var i = 0; i < spark.points.length; i++) {
    if (spark.points[i] === null) {
      if (line.length > 0) lines.push(line)
      line = []
    } else {
      line.push({ x: x(i), y: y(spark.points[i]) })
    }
  }
  if (line.length > 0) lines.push(line)
  return { band: spark.band ? { top: y(spark.band.highMs), bottom: y(spark.band.lowMs) } : null, lines: lines }
}

function rgb(hex) {
  var match = /^#([0-9a-fA-F]{6})$/.exec(String(hex || ""))
  if (!match) return null
  var n = parseInt(match[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function toHex(channels) {
  return "#" + channels.map(function(v) {
    var s = Math.round(v).toString(16)
    return s.length === 1 ? "0" + s : s
  }).join("")
}

function hexOf(color) {
  return color ? toHex([color.r * 255, color.g * 255, color.b * 255]) : ""
}

function blend(top, alpha, bottom) {
  var a = rgb(top)
  var b = rgb(bottom)
  if (!a || !b) return ""
  return toHex([0, 1, 2].map(function(i) { return a[i] * alpha + b[i] * (1 - alpha) }))
}

function luminance(hex) {
  var c = rgb(hex)
  if (!c) return null
  var lin = c.map(function(v) {
    var s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
}

function contrast(a, b) {
  var x = luminance(a)
  var y = luminance(b)
  if (x === null || y === null) return 0
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

function cardSurface(palette) {
  return blend(palette.text, CARD_TINT, palette.popup)
}

function pillSurface(roleHex, card) {
  return blend(roleHex, PILL_TINT, card)
}

function inkRoles(role) {
  return INK_ROLES.hasOwnProperty(role) ? INK_ROLES[role] : ["text"]
}

function highlightRoles(severity) {
  return severity === "urgent" || severity === "warning" ? INK_ROLES[severity] : null
}

function ink(palette, roles, surface) {
  for (var i = 0; i < roles.length; i++) {
    var candidate = palette[roles[i]]
    if (candidate && contrast(candidate, surface) >= CONTRAST_MIN) return candidate
  }
  return palette[roles[roles.length - 1]]
}

function highlightInk(palette, severity, surface) {
  var roles = highlightRoles(severity)
  return roles === null ? palette.text : ink(palette, roles, surface)
}
