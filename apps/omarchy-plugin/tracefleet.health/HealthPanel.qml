import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

Column {
  id: root

  property var view
  property string window: ""
  property var expanded: ({})
  property var confirming: ({})
  property var colorFor
  property var strings
  property string switchError: ""
  property var palette
  property var prefs
  property string cardHex: ""

  signal windowChosen(string window)
  signal cardToggled(string id, bool open)
  signal openApp()
  signal switchRequested(string id)
  signal switchConfirmed(string fromId, string toId, string reason)
  signal switchCancelled(string id)
  signal clearPreference()

  function preferenceName() {
    if (!root.view.preference) return ""
    var id = root.view.preference.provider
    for (var i = 0; i < root.view.providers.length; i++) {
      if (root.view.providers[i].id === id) return root.view.providers[i].name
    }
    return id
  }

  spacing: Style.space(8)

  RowLayout {
    width: parent.width
    spacing: Style.space(8)

    PlainText {
      Layout.fillWidth: true
      text: root.view.title
      color: root.palette.text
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
      foreground: root.palette.text
      onChanged: function(value) { root.windowChosen(value) }
    }

    Button {
      objectName: "openApp"
      text: root.strings.t("openApp")
      fontSize: Style.font.bodySmall
      foreground: root.palette.text
      horizontalPadding: Style.space(8)
      verticalPadding: Style.space(2)
      onClicked: root.openApp()
    }
  }

  PlainText {
    width: parent.width
    text: root.view.ok ? root.view.summary : root.strings.t("unavailable").arg(root.view.error)
    color: !root.view.ok
      ? Model.highlightInk(root.palette, "urgent", root.palette.popup)
      : root.view.severity ? Model.highlightInk(root.palette, root.view.severity, root.palette.popup) : Util.alpha(root.palette.text, root.prefs.palette === "high-contrast" ? 1 : 0.75)
    font.bold: root.view.ok && Model.highlightRoles(root.view.severity) !== null
  }

  RowLayout {
    visible: root.view.preference !== null
    width: parent.width
    spacing: Style.space(8)

    PlainText {
      Layout.fillWidth: true
      text: root.strings.t("preference").arg(root.preferenceName())
      color: root.palette.text
      font.pixelSize: Style.font.bodySmall
    }

    Button {
      objectName: "clearPreference"
      text: root.strings.t("clearPreference")
      fontSize: Style.font.bodySmall
      foreground: root.palette.text
      horizontalPadding: Style.space(8)
      verticalPadding: Style.space(2)
      onClicked: root.clearPreference()
    }
  }

  PlainText {
    visible: root.switchError !== ""
    width: parent.width
    text: root.strings.t("switchFailed").arg(root.switchError)
    color: Model.highlightInk(root.palette, "urgent", root.palette.popup)
    font.pixelSize: Style.font.bodySmall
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
      palette: root.palette
      prefs: root.prefs
      cardHex: root.cardHex
      confirming: root.confirming[modelData.id] === true
      onToggled: root.cardToggled(modelData.id, expanded)
      onSwitchRequested: root.switchRequested(modelData.id)
      onSwitchConfirmed: {
        var target = modelData.switchTo && modelData.switchTo.length > 0 ? modelData.switchTo[0] : null
        if (target) root.switchConfirmed(modelData.id, target.id, modelData.hint)
      }
      onSwitchCancelled: root.switchCancelled(modelData.id)
    }
  }
}
