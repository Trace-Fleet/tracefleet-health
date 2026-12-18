import QtQuick
import QtQuick.Controls

Button {
    id: control

    property bool accented: false
    readonly property bool filled: accented || checked

    flat: true
    horizontalPadding: 14
    verticalPadding: 8

    background: Rectangle {
        implicitWidth: 64
        implicitHeight: 36
        radius: theme.radius
        color: theme.controlFill(control.filled)
        border.width: control.filled ? 0 : 1
        border.color: theme.colors.selection
    }

    contentItem: Text {
        text: control.text
        font: control.font
        color: theme.controlInk(control.filled)
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
    }
}
