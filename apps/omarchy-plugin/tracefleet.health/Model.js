var ROLES = ["good", "warning", "urgent", "muted", "foreground"]
var MAX_TOOLTIP = 300

function plain(value, max) {
  return String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, max)
}

function text(value, max) {
  return typeof value === "string" ? plain(value, max) : ""
}

function unavailable(error) {
  return { ok: false, error: error, demo: false, dot: { color: "urgent", hollow: true }, tooltip: "" }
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
  return { ok: true, error: "", demo: parsed.demo === true, dot: dot, tooltip: text(parsed.tooltip, MAX_TOOLTIP) }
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
