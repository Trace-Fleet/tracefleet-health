import QtQuick
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

BarWidget {
  id: root
  moduleName: "tracefleet.health"
  implicitWidth: row.implicitWidth
  implicitHeight: row.implicitHeight

  property var health: ({ ok: true, error: "", demo: false, providers: [] })
  property bool loaded: false

  Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  function colorFor(status) {
    var role = Model.colorRole(status)
    if (role === "urgent") return Commons.Color.urgent
    if (role === "warning") return Commons.Color.warning
    if (role === "muted") return Commons.Color.muted
    return root.bar ? root.bar.barForeground : Commons.Color.foreground
  }

  function placeholderTooltip() {
    if (!root.health.ok) return strings.t("unavailable").arg(root.health.error)
    return strings.t("empty")
  }

  function tooltipFor(provider) {
    return root.health.demo ? strings.t("demo") + "\n" + provider.tooltip : provider.tooltip
  }

  function openWatch() {
    if (root.bar) root.bar.run("omarchy-launch-floating-terminal-with-presentation tracefleet-health watch")
  }

  Process {
    id: statusProc
    command: ["tracefleet-health", "status"]
    stdout: StdioCollector {
      waitForEnd: true
      onStreamFinished: {
        root.health = Model.parseStatus(text)
        root.loaded = true
      }
    }
    onExited: function(exitCode) {
      if (exitCode !== 0) {
        root.health = { ok: false, error: "tracefleet-health exited " + exitCode, demo: false, providers: [] }
        root.loaded = true
      }
    }
  }

  Timer {
    interval: 5000
    running: root.visible
    repeat: true
    triggeredOnStart: true
    onTriggered: if (!statusProc.running) statusProc.running = true
  }

  Row {
    id: row
    anchors.fill: parent

    Repeater {
      model: root.health.providers

      WidgetButton {
        required property var modelData
        bar: root.bar
        text: Model.dot(modelData.status)
        foreground: root.colorFor(modelData.status)
        useActiveColor: false
        horizontalMargin: 4
        tooltipText: root.tooltipFor(modelData)
        onPressed: root.openWatch()
      }
    }

    WidgetButton {
      visible: root.health.providers.length === 0
      bar: root.bar
      text: "○"
      foreground: root.health.ok ? Commons.Color.muted : Commons.Color.urgent
      useActiveColor: false
      horizontalMargin: 4
      tooltipText: root.placeholderTooltip()
      onPressed: root.openWatch()
    }
  }
}
