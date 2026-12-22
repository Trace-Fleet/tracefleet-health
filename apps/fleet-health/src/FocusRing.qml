import QtQuick

// A 2px foreground ring just outside the parent control while the keyboard,
// not the pointer, has focus on it.
Rectangle {
    readonly property bool keyboardFocus: parent && (parent.visualFocus !== undefined ? parent.visualFocus : parent.activeFocus)

    objectName: "focusRing"
    anchors.fill: parent
    anchors.margins: -3
    z: 10
    radius: theme.radius > 0 ? theme.radius + 3 : 0
    color: "transparent"
    border.width: 2
    border.color: theme.foreground
    visible: preferences.focusRings && keyboardFocus === true
}
