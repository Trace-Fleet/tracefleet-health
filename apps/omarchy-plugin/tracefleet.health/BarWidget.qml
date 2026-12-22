import QtQuick
import QtQuick.Controls
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

BarWidget {
  id: root
  moduleName: "tracefleet.health"
  visible: Model.barVisible(root.health, root.prefs, root.popupOpen)
  implicitWidth: root.visible ? button.implicitWidth : 0
  implicitHeight: button.implicitHeight

  property var health: Model.parseStatus(JSON.stringify({ dot: { color: "muted", hollow: true } }))
  property var panelView: health
  property string window: "15m"
  property bool popupOpen: false
  property bool panelQueued: false
  property var expanded: ({})
  property var confirming: ({})
  property string themeGreen: ""
  property string switchError: ""
  property var switchCommand: ["tracefleet-health", "switch", "--show"]
  property var switchQueue: []
  property var prefs: Model.parsePreferences("")
  readonly property string preferencesPath: Model.preferencesPath({
    TRACEFLEET_HEALTH_PREFERENCES_FILE: Quickshell.env("TRACEFLEET_HEALTH_PREFERENCES_FILE") || "",
    XDG_CONFIG_HOME: Quickshell.env("XDG_CONFIG_HOME") || "",
    HOME: Quickshell.env("HOME") || ""
  })

  readonly property var inkPalette: Model.paletteFor({
    popup: Model.hexOf(Commons.Color.popups.background),
    text: Model.hexOf(Commons.Color.popups.text),
    good: root.themeGreen,
    warning: Model.hexOf(Commons.Color.warning),
    urgent: Model.hexOf(Commons.Color.urgent),
    accent: Model.hexOf(Commons.Color.accent),
    muted: Model.hexOf(Commons.Color.muted)
  }, root.prefs.palette)
  readonly property string cardHex: Model.cardSurface(root.inkPalette)

  function close() { root.popupOpen = false }

  onPopupOpenChanged: {
    if (root.popupOpen) root.refreshPanel()
    else {
      root.expanded = ({})
      root.confirming = ({})
      root.switchError = ""
    }
  }

  function roleColor(role, fallback) {
    if (root.prefs.palette !== "default" && root.inkPalette.hasOwnProperty(role)) return root.inkPalette[role]
    if (role === "good") return root.themeGreen !== "" ? root.themeGreen : fallback
    if (role === "urgent") return Commons.Color.urgent
    if (role === "warning") return Commons.Color.warning
    if (role === "muted") return Commons.Color.muted
    return fallback
  }

  function chooseWindow(window) {
    if (window === root.window) return
    root.window = window
    root.refreshPanel()
  }

  function toggleCard(id, open) {
    var next = Object.assign({}, root.expanded)
    next[id] = !open
    root.expanded = next
  }

  function refreshPanel() {
    if (panelProc.running) root.panelQueued = true
    else panelProc.running = true
  }

  function askSwitch(id) {
    var next = Object.assign({}, root.confirming)
    next[id] = true
    root.confirming = next
  }

  function cancelSwitch(id) {
    var next = Object.assign({}, root.confirming)
    delete next[id]
    root.confirming = next
  }

  function startSwitch(command) {
    if (switchProc.running) {
      root.switchQueue = root.switchQueue.concat([command])
      return
    }
    root.switchError = ""
    root.switchCommand = command
    switchProc.running = true
  }

  function runSwitch(fromId, toId, reason) {
    root.switchError = ""
    root.startSwitch(["tracefleet-health", "switch", "--to", toId, "--from", fromId, "--reason", reason || "Confirmed switch.", "--source", "health-panel", "--window", root.window])
  }

  function clearPreference() {
    root.switchError = ""
    root.startSwitch(["tracefleet-health", "switch", "--clear", "--source", "health-panel"])
  }

  Translations { id: tr; directory: Qt.resolvedUrl("i18n") }

  FileView {
    path: Commons.Color.currentThemePath + "/colors.toml"
    watchChanges: true
    printErrors: false
    onLoaded: root.themeGreen = Model.themeGreen(text())
    onFileChanged: reload()
  }

  property var prefsLoad: Model.PREFERENCES_LOAD
  property var prefsCheckExit: null

  function applyPreferences(raw, symlinked) {
    var next = Model.guardedPreferences(raw, symlinked)
    if (JSON.stringify(next) !== JSON.stringify(root.prefs)) root.prefs = next
  }

  function stepPreferences(event) {
    var step = Model.preferencesStep(root.prefsLoad, event)
    root.prefsLoad = step.state
    if (step.apply) root.applyPreferences(step.apply.raw, step.apply.symlinked)
    if (step.check !== null) Qt.callLater(function() { prefsLinkCheck.running = true })
  }

  FileView {
    id: prefsFile
    path: root.preferencesPath
    watchChanges: true
    printErrors: false
    onLoaded: root.stepPreferences({ type: "loaded", raw: text() })
    onLoadFailed: root.stepPreferences({ type: "failed" })
    onFileChanged: reload()
  }

  // Fleet Health never reads or writes a symlinked preferences file, so the bar refuses one too.
  Process {
    id: prefsLinkCheck
    command: ["test", "-L", root.preferencesPath]
    onExited: function(exitCode, exitStatus) { root.prefsCheckExit = { code: exitCode, status: exitStatus } }
    onRunningChanged: if (!running) {
      var exit = root.prefsCheckExit
      root.prefsCheckExit = null
      root.stepPreferences({ type: "checked", symlinked: Model.linkCheckSymlinked(exit) })
    }
  }

  ShellIpc {
    target: "tracefleet.health"
    function open(): void { root.popupOpen = true }
    function close(): void { root.popupOpen = false }
    function toggle(): void { root.popupOpen = !root.popupOpen }
  }

  Process {
    id: statusProc
    command: ["tracefleet-health", "status"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: root.health = Model.parseStatus(text)
    }
    onExited: function(exitCode) {
      if (exitCode !== 0) root.health = Model.unavailable("tracefleet-health exited " + exitCode)
    }
  }

  Timer {
    interval: 5000
    running: true
    repeat: true
    triggeredOnStart: true
    onTriggered: {
      // A file the Fleet Health window creates after the shell started may raise no watch event.
      prefsFile.reload()
      if (!statusProc.running) statusProc.running = true
    }
  }

  Process {
    id: appProc
    command: ["fleet-health"]
  }

  Process {
    id: switchProc
    command: root.switchCommand
    stdout: StdioCollector { waitForEnd: true }
    stderr: StdioCollector {
      id: switchErr
      waitForEnd: true
    }
    onExited: function(exitCode) {
      root.switchError = Model.switchErrorAfterExit(exitCode, switchErr.text, "tracefleet-health exited " + exitCode)
      if (exitCode === 0) {
        root.confirming = ({})
        root.refreshPanel()
        if (!statusProc.running) statusProc.running = true
      }
      if (root.switchQueue.length > 0) {
        var next = root.switchQueue[0]
        root.switchQueue = root.switchQueue.slice(1)
        root.startSwitch(next)
      }
    }
  }

  Process {
    id: panelProc
    command: ["tracefleet-health", "status", "--window", root.window]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        var parsed = Model.parseStatus(text)
        if (!parsed.ok || parsed.window === root.window) root.panelView = parsed
      }
    }
    onExited: function(exitCode) {
      if (exitCode !== 0) root.panelView = Model.unavailable("tracefleet-health exited " + exitCode)
      if (root.panelQueued) {
        root.panelQueued = false
        Qt.callLater(root.refreshPanel)
      }
    }
  }

  Timer {
    interval: 5000
    running: root.popupOpen
    repeat: true
    onTriggered: root.refreshPanel()
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: Model.glyph(root.health.dot)
    foreground: root.roleColor(root.health.dot.color, root.bar ? root.bar.barForeground : Commons.Color.foreground)
    useActiveColor: false
    horizontalMargin: 4
    Accessible.name: tr.t(Model.statusWord(root.health))
    tooltipText: root.popupOpen ? "" : (root.health.ok ? root.health.tooltip : tr.t("unavailable").arg(root.health.error))
    onPressed: root.popupOpen = !root.popupOpen
  }

  PopupCard {
    id: popup
    anchorItem: root
    bar: root.bar
    owner: root
    open: root.popupOpen
    contentWidth: popup.fittedContentWidth(Style.space(470))
    contentHeight: popup.fittedContentHeight(healthPanel.implicitHeight)

    Flickable {
      anchors.fill: parent
      contentWidth: width
      contentHeight: healthPanel.implicitHeight
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      interactive: contentHeight > height
      ScrollIndicator.vertical: ScrollIndicator {}

      HealthPanel {
        id: healthPanel
        width: parent.width
        view: root.panelView
        window: root.window
        expanded: root.expanded
        confirming: root.confirming
        switchError: root.switchError
        palette: root.inkPalette
        prefs: root.prefs
        cardHex: root.cardHex
        colorFor: function(role) { return root.roleColor(role, root.inkPalette.text) }
        strings: tr
        onWindowChosen: function(window) { root.chooseWindow(window) }
        onCardToggled: function(id, open) { root.toggleCard(id, open) }
        onOpenApp: if (!appProc.running) appProc.running = true
        onSwitchRequested: function(id) { root.askSwitch(id) }
        onSwitchConfirmed: function(fromId, toId, reason) { root.runSwitch(fromId, toId, reason) }
        onSwitchCancelled: function(id) { root.cancelSwitch(id) }
        onClearPreference: root.clearPreference()
      }
    }
  }
}
