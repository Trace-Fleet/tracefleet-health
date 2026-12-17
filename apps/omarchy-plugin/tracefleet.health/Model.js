var ROLES = ["good", "warning", "urgent", "muted", "foreground"]
var MAX_TOOLTIP = 300
var MAX_PROVIDERS = 8
var MAX_DETAILS = 5
var MAX_WINDOWS = 5
var SPARK_POINTS = 12
var SHORT = 40
var LONG = 300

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

function parseDetail(raw) {
  return { label: text(raw && raw.label, SHORT), value: text(raw && raw.value, SHORT), help: text(raw && raw.help, LONG) }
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
    open: raw.open === true,
    sentence: text(raw.sentence, LONG),
    spark: parseSpark(raw.spark),
    learning: parseLearning(raw.learning),
    details: list(raw.details, MAX_DETAILS).map(parseDetail),
    status: text(raw.status, LONG),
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
  return dot.hollow ? "○" : "●"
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
