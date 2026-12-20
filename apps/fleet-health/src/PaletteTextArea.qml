import QtQuick
import QtQuick.Controls

// A scrolling plain-text field. Tab leaves it, and Ctrl+Enter submits.
ScrollView {
    id: field

    property alias text: area.text
    property alias readOnly: area.readOnly
    property string hint: ""
    property string areaName: ""
    property string placeholderName: ""

    signal submitted()

    function focusField(reason) { area.forceActiveFocus(reason) }
    function clear() { area.clear() }

    contentWidth: availableWidth
    background: Rectangle {
        radius: theme.radius
        color: theme.background
        border.width: area.activeFocus ? 2 : 1
        border.color: area.activeFocus ? theme.foreground : theme.secondary

        Label {
            objectName: field.placeholderName
            x: 10
            y: 10
            width: parent.width - 20
            visible: field.hint !== "" && area.text === "" && area.preeditText === ""
            text: field.hint
            elide: Text.ElideRight
            color: theme.boardNote
        }
    }

    TextArea {
        id: area
        objectName: field.areaName
        focus: true
        padding: 10
        topPadding: 10
        bottomPadding: 10
        background: null
        textFormat: TextEdit.PlainText
        wrapMode: TextEdit.Wrap
        color: theme.foreground
        selectionColor: theme.colors ? theme.controlFill(true) : theme.foreground
        selectedTextColor: theme.colors ? theme.controlInk(true) : theme.background
        Accessible.name: field.Accessible.name

        Keys.onPressed: function (event) {
            if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && event.modifiers & Qt.ControlModifier) {
                field.submitted()
                event.accepted = true
            } else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
                const forward = event.key === Qt.Key_Tab
                area.nextItemInFocusChain(forward).forceActiveFocus(forward ? Qt.TabFocusReason : Qt.BacktabFocusReason)
                event.accepted = true
            }
        }
    }
}
