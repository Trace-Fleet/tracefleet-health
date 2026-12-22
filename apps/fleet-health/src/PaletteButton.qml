import QtQuick
import QtQuick.Controls

Button {
    id: control
    FocusRing {}

    property bool accented: false
    property bool enterPresses: true
    readonly property bool filled: accented || checked
    readonly property bool marked: visualFocus || down || hovered
    readonly property int edge: !enabled ? 0 : (marked ? 2 : (filled ? 0 : 1))
    readonly property color fill: theme.colors ? theme.controlFill(filled) : theme.background
    readonly property color ink: {
        theme.colors
        return !enabled && !filled ? theme.secondary : theme.controlInk(filled)
    }

    flat: true
    horizontalPadding: 14
    verticalPadding: 8

    // The window's Space shortcut would otherwise refresh instead of pressing a focused button.
    Keys.onShortcutOverride: function (event) {
        if (event.key === Qt.Key_Space && visualFocus)
            event.accepted = true
    }
    Keys.onReturnPressed: function (event) { pressWithEnter(event) }
    Keys.onEnterPressed: function (event) { pressWithEnter(event) }

    function pressWithEnter(event) {
        event.accepted = enterPresses
        if (enterPresses && !event.isAutoRepeat)
            click()
    }

    background: Rectangle {
        implicitWidth: 64
        implicitHeight: 36
        radius: theme.radius
        color: control.fill
        border.width: control.edge
        border.color: control.marked ? control.ink : theme.colors.selection
    }

    contentItem: Text {
        text: control.text
        font: control.font
        color: control.ink
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
        elide: Text.ElideRight
    }
}
