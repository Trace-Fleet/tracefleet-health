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
  property string cardHex: ""
  property bool confirming: false

  signal toggled()
  signal switchRequested()
  signal switchConfirmed()
  signal switchCancelled()

  readonly property color roleColor: root.colorFor(root.card.dot.color)
  readonly property color muted: Util.alpha(Commons.Color.popups.text, 0.62)
  readonly property color pillColor: root.roleColor
  readonly property string pillSurface: Model.pillSurface(Model.hexOf(root.roleColor), root.cardHex)
  readonly property string pillInk: Model.ink(root.palette, Model.inkRoles(root.card.dot.color), root.pillSurface)
  readonly property int pad: Style.space(10)
  readonly property string subtitle: [root.card.maker, root.card.model, root.card.moreModels].filter(function(part) { return part !== "" }).join(" · ")
  readonly property var switchTarget: root.card.switchTo && root.card.switchTo.length > 0 ? root.card.switchTo[0] : null

  implicitHeight: column.implicitHeight + root.pad * 2
  radius: Style.cornerRadius
  color: Util.alpha(Commons.Color.popups.text, Model.CARD_TINT)
  border.width: root.card.open ? Math.max(1, Style.space(1)) : 0
  border.color: Util.alpha(root.roleColor, 0.6)

  Column {
    id: column
    x: root.pad
    y: root.pad
    width: root.width - root.pad * 2
    spacing: Style.space(5)

    RowLayout {
      width: parent.width
      spacing: Style.space(8)

      Rectangle {
        Layout.alignment: Qt.AlignVCenter
        implicitWidth: Style.space(10)
        implicitHeight: Style.space(10)
        radius: width / 2
        color: root.card.dot.hollow ? "transparent" : root.roleColor
        border.width: root.card.dot.hollow ? Math.max(1, Style.space(2)) : 0
        border.color: root.roleColor
      }

      PlainText {
        text: root.card.name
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
        color: Util.alpha(root.pillColor, Model.PILL_TINT)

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
        bandColor: Util.alpha(Commons.Color.popups.text, 0.13)
      }

      Row {
        visible: root.card.spark !== null && root.card.spark.band !== null
        spacing: Style.space(5)

        Rectangle {
          anchors.verticalCenter: parent.verticalCenter
          width: Style.space(12)
          height: Style.space(7)
          color: Util.alpha(Commons.Color.popups.text, 0.13)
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
        color: Util.alpha(Commons.Color.popups.text, 0.13)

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
        foreground: Commons.Color.popups.text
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
        font.pixelSize: Style.font.bodySmall
      }

      Row {
        spacing: Style.space(8)

        Button {
          objectName: "confirm-switch-" + root.card.id
          text: root.strings.t("switch")
          fontSize: Style.font.bodySmall
          foreground: Commons.Color.popups.text
          horizontalPadding: Style.space(8)
          verticalPadding: Style.space(2)
          enabled: root.switchTarget !== null
          onClicked: root.switchConfirmed()
        }

        Button {
          objectName: "cancel-switch-" + root.card.id
          text: root.strings.t("cancel")
          fontSize: Style.font.bodySmall
          foreground: Commons.Color.popups.text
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
      foreground: Commons.Color.popups.text
      horizontalPadding: Style.space(8)
      verticalPadding: Style.space(2)
      onClicked: root.toggled()
    }
  }
}
