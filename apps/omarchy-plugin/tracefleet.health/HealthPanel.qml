import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui

Column {
  id: root

  property var view
  property string window: ""
  property var expanded: ({})
  property var colorFor
  property var strings

  signal windowChosen(string window)
  signal cardToggled(string id, bool open)
  signal openApp()

  spacing: Style.space(8)

  RowLayout {
    width: parent.width
    spacing: Style.space(8)

    PlainText {
      Layout.fillWidth: true
      text: root.view.title
      font.pixelSize: Style.font.title
      font.bold: true
      wrapMode: Text.NoWrap
      elide: Text.ElideRight
    }

    ButtonGroup {
      objectName: "windows"
      options: root.view.windows
      value: root.window
      focusable: false
      fontSize: Style.font.bodySmall
      foreground: Commons.Color.popups.text
      onChanged: function(value) { root.windowChosen(value) }
    }

    Button {
      objectName: "openApp"
      text: root.strings.t("openApp")
      fontSize: Style.font.bodySmall
      foreground: Commons.Color.popups.text
      horizontalPadding: Style.space(8)
      verticalPadding: Style.space(2)
      onClicked: root.openApp()
    }
  }

  PlainText {
    width: parent.width
    text: root.view.ok ? root.view.summary : root.strings.t("unavailable").arg(root.view.error)
    color: root.view.ok ? Util.alpha(Commons.Color.popups.text, 0.75) : Commons.Color.urgent
  }

  Repeater {
    model: root.view.providers

    ProviderCard {
      required property var modelData
      width: root.width
      card: modelData
      expanded: root.expanded[modelData.id] !== undefined ? root.expanded[modelData.id] : modelData.open
      colorFor: root.colorFor
      strings: root.strings
      onToggled: root.cardToggled(modelData.id, expanded)
    }
  }
}
