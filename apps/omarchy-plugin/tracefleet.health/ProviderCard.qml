import QtQuick
import QtQuick.Layouts
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

Rectangle {
  id: root

  property var card
  property bool expanded: false
  property var colorFor
  property var strings
  property var palette
  property var prefs
  property string cardHex: ""
  property bool confirming: false

  signal toggled()
  signal switchRequested()
  signal switchConfirmed()
  signal switchCancelled()

  readonly property color roleColor: root.colorFor(root.card.dot.color)
  readonly property bool highContrast: root.prefs.palette === "high-contrast"
  readonly property bool strongBorders: root.prefs.strongBorders || root.highContrast
  readonly property color muted: Util.alpha(root.palette.text, root.highContrast ? 0.9 : 0.62)
  readonly property color pillColor: root.roleColor
  readonly property string pillSurface: Model.pillSurface(Model.hexOf(root.roleColor), root.cardHex)
  readonly property string pillInk: Model.ink(root.palette, Model.inkRoles(root.card.dot.color), root.pillSurface)
  readonly property color bandColor: Util.alpha(root.palette.text, 0.13)
  readonly property int pad: Style.space(10)
  readonly property string subtitle: [root.card.maker, root.card.model, root.card.moreModels].filter(function(part) { return part !== "" }).join(" · ")
  readonly property var switchTarget: root.card.switchTo && root.card.switchTo.length > 0 ? root.card.switchTo[0] : null

  implicitHeight: column.implicitHeight + root.pad * 2
  radius: Style.cornerRadius
  color: root.cardHex
  border.width: root.strongBorders ? Math.max(2, Style.space(2)) : root.card.open ? Math.max(1, Style.space(1)) : 0
  border.color: root.strongBorders ? Util.alpha(root.palette.text, 0.85) : Util.alpha(root.roleColor, 0.6)

  Column {
    id: column
    x: root.pad
    y: root.pad
    width: root.width - root.pad * 2
    spacing: Style.space(5)

    RowLayout {
      width: parent.width
      spacing: Style.space(8)

      PlainText {
        objectName: "statusGlyph"
        Layout.alignment: Qt.AlignVCenter
        text: Model.glyph(root.card.dot)
        color: root.roleColor
        font.pixelSize: Style.font.subtitle
        font.bold: true
        wrapMode: Text.NoWrap
        Accessible.name: root.strings.t(Model.statusWord({ ok: true, dot: root.card.dot }))
      }

      PlainText {
        text: root.card.name
        color: root.palette.text
        font.pixelSize: Style.font.subtitle
        font.bold: true
        wrapMode: Text.NoWrap
      }

      PlainText {
        Layout.fillWidth: true
        text: root.subtitle
        color: root.muted
        font.pixelSize: Style.font.bodySmall
        wrapMode: Text.NoWrap
        elide: Text.ElideRight
      }

      Rectangle {
        implicitWidth: pill.implicitWidth + Style.space(16)
        implicitHeight: pill.implicitHeight + Style.space(4)
        radius: height / 2
        color: root.pillSurface
        border.width: root.strongBorders ? 1 : 0
        border.color: root.pillInk

        PlainText {
          id: pill
          anchors.centerIn: parent
          text: root.card.pill
          color: root.pillInk
          font.pixelSize: Style.font.caption
          font.bold: true
          wrapMode: Text.NoWrap
        }
      }
    }

    PlainText {
      width: parent.width
      text: root.card.sentence
      color: Model.highlightInk(root.palette, root.card.severity, root.cardHex)
      font.bold: Model.highlightRoles(root.card.severity) !== null
    }

    Column {
      visible: root.card.spark !== null
      width: parent.width
      spacing: Style.space(3)

      Sparkline {
        width: parent.width
        height: Style.space(30)
        spark: root.card.spark
        lineColor: root.roleColor
        bandColor: root.bandColor
      }

      Row {
        visible: root.card.spark !== null && root.card.spark.band !== null
        spacing: Style.space(5)

        Rectangle {
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(12)
          height: Style.space(7)
          color: root.bandColor
        }

        PlainText {
          text: root.card.spark && root.card.spark.band ? root.card.spark.band.label : ""
          color: root.muted
          font.pixelSize: Style.font.caption
          wrapMode: Text.NoWrap
        }
      }
    }

    Column {
      visible: root.card.learning !== null
      width: parent.width
      spacing: Style.space(4)

      Rectangle {
        id: track
        width: parent.width
        height: Style.space(6)
        radius: height / 2
        color: root.bandColor

        Rectangle {
          width: root.card.learning ? track.width * Math.min(1, root.card.learning.seen / root.card.learning.needed) : 0
          height: parent.height
          radius: parent.radius
          color: root.roleColor
        }
      }

      PlainText {
        text: root.card.learning ? root.card.learning.text : ""
        color: root.muted
        font.pixelSize: Style.font.caption
      }
    }

    PlainText {
      visible: text !== ""
      width: parent.width
      text: root.card.status
      color: Model.highlightInk(root.palette, root.card.statusSeverity, root.cardHex)
      font.bold: Model.highlightRoles(root.card.statusSeverity) !== null
      font.pixelSize: Style.font.bodySmall
    }

    PlainText {
      visible: text !== ""
      width: parent.width
      text: root.card.hint
      color: root.muted
      font.pixelSize: Style.font.bodySmall
    }

    Row {
      visible: root.switchTarget !== null && !root.confirming
      spacing: Style.space(8)

      Button {
        objectName: "switch-" + root.card.id
        text: root.strings.t("switch")
        fontSize: Style.font.bodySmall
        foreground: root.palette.text
        horizontalPadding: Style.space(8)
        verticalPadding: Style.space(2)
        onClicked: root.switchRequested()
      }
    }

    Column {
      visible: Model.switchConfirmVisible(root.confirming)
      width: parent.width
      spacing: Style.space(6)

      PlainText {
        width: parent.width
        text: root.switchTarget ? root.strings.t("confirmSwitch").arg(root.switchTarget.name) : ""
        color: root.palette.text
        font.pixelSize: Style.font.bodySmall
      }

      Row {
        spacing: Style.space(8)

        Button {
          objectName: "confirm-switch-" + root.card.id
          text: root.strings.t("switch")
          fontSize: Style.font.bodySmall
          foreground: root.palette.text
          horizontalPadding: Style.space(8)
          verticalPadding: Style.space(2)
          enabled: root.switchTarget !== null
          onClicked: root.switchConfirmed()
        }

        Button {
          objectName: "cancel-switch-" + root.card.id
          text: root.strings.t("cancel")
          fontSize: Style.font.bodySmall
          foreground: root.palette.text
          horizontalPadding: Style.space(8)
          verticalPadding: Style.space(2)
          onClicked: root.switchCancelled()
        }
      }
    }

    Column {
      visible: root.expanded
      width: parent.width
      spacing: Style.space(2)

      Repeater {
        model: root.card.details

        Item {
          required property var modelData
          width: parent.width
          implicitHeight: Math.max(label.implicitHeight, value.implicitHeight)

          PlainText {
            id: label
            text: modelData.label
            color: Model.highlightRoles(modelData.severity) !== null ? Model.highlightInk(root.palette, modelData.severity, root.cardHex) : root.muted
            font.bold: Model.highlightRoles(modelData.severity) !== null
            font.pixelSize: Style.font.bodySmall
            wrapMode: Text.NoWrap
            font.underline: labelHover.hovered

            HoverHandler {
              id: labelHover
              cursorShape: Qt.WhatsThisCursor
            }

            PanelToolTip {
              visible: labelHover.hovered && modelData.help !== ""
              text: modelData.help
            }
          }

          PlainText {
            id: value
            anchors.right: parent.right
            text: modelData.value
            color: Model.highlightInk(root.palette, modelData.severity, root.cardHex)
            font.bold: Model.highlightRoles(modelData.severity) !== null
            font.pixelSize: Style.font.bodySmall
            wrapMode: Text.NoWrap
          }
        }
      }
    }

    Button {
      objectName: "details-" + root.card.id
      text: root.expanded ? root.strings.t("hideDetails") : root.strings.t("details")
      fontSize: Style.font.bodySmall
      foreground: root.palette.text
      horizontalPadding: Style.space(8)
      verticalPadding: Style.space(2)
      onClicked: root.toggled()
    }
  }
}
