var STATUSES = ["idle", "green", "learning", "amber", "red"]
var MAX_PROVIDERS = 8
var MAX_TEXT = 40
var MAX_TOOLTIP = 4000

function plain(value, max) {
  return String(value).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").slice(0, max)
}

function parseStatus(raw) {
  var parsed
  try {
    parsed = JSON.parse(String(raw || "").trim())
  } catch (e) {
    return { ok: false, error: "status output is not JSON", demo: false, providers: [] }
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.providers)) {
    return { ok: false, error: "status output has no providers", demo: false, providers: [] }
  }
  var providers = []
  for (var i = 0; i < parsed.providers.length && providers.length < MAX_PROVIDERS; i++) {
    var p = parsed.providers[i]
    if (!p || typeof p.provider !== "string" || STATUSES.indexOf(p["class"]) === -1) continue
    providers.push({
      provider: plain(p.provider, MAX_TEXT),
      text: plain(typeof p.text === "string" ? p.text : p.provider, MAX_TEXT),
      tooltip: plain(typeof p.tooltip === "string" ? p.tooltip : p.provider, MAX_TOOLTIP),
      status: p["class"]
    })
  }
  return { ok: true, error: "", demo: parsed.demo === true, providers: providers }
}

function colorRole(status) {
  if (status === "red") return "urgent"
  if (status === "amber") return "warning"
  if (status === "green" || status === "learning") return "foreground"
  return "muted"
}

function dot(status) {
  return status === "learning" ? "○" : "●"
}
