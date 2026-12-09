import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

BarWidget {
  id: root
  moduleName: "tracefleet.health"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  property var health: ({ ok: true, error: "", demo: false, dot: { color: "muted", hollow: true }, tooltip: "" })
  property string themeGreen: ""

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  FileView {
    path: Commons.Color.currentThemePath + "/colors.toml"
    watchChanges: true
    printErrors: false
    onLoaded: root.themeGreen = Model.themeGreen(text())
    onFileChanged: reload()
  }

  function colorFor(role) {
    if (role === "good") return root.themeGreen !== "" ? root.themeGreen : Commons.Color.foreground
    if (role === "urgent") return Commons.Color.urgent
    if (role === "warning") return Commons.Color.warning
    if (role === "muted") return Commons.Color.muted
    return root.bar ? root.bar.barForeground : Commons.Color.foreground
  }

  function openWatch() {
    if (root.bar) root.bar.run("omarchy-launch-floating-terminal-with-presentation tracefleet-health watch")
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
    running: root.visible
    repeat: true
    triggeredOnStart: true
    onTriggered: if (!statusProc.running) statusProc.running = true
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: Model.glyph(root.health.dot)
    foreground: root.colorFor(root.health.dot.color)
    useActiveColor: false
    horizontalMargin: 4
    tooltipText: root.health.ok ? root.health.tooltip : strings.t("unavailable").arg(root.health.error)
    onPressed: root.openWatch()
  }
}
