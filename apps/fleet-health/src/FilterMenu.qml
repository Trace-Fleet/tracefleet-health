import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

// A multi-select filter for the Sessions bar. The button names what is checked,
// and the popup holds one checkable row per choice. Choice 0 is the reset row,
// whose id is "all". An empty selection means that row is checked. Clicking a
// row toggles it and leaves the popup open.
PaletteButton {
    id: control

    // Each choice is { id, label }.
    property var choices: []
    // The checked ids, or [] for every item.
    property var selected: []
    // False while the filter is off screen. An open popup then closes.
    property bool filterActive: true
    // Rows shown before the popup scrolls.
    property int visibleRows: 6
    readonly property int rowHeight: 36

    // Emitted with the id of the row a click, Space, or Enter toggled.
    signal optionToggled(string id)

    readonly property var allChoice: choices.length > 0 ? choices[0] : ({ id: "all", label: "" })
    readonly property var checkedLabels: {
        var known = choices.filter(function (choice) {
            return choice.id !== "all" && selected.indexOf(choice.id) >= 0
        }).map(function (choice) { return choice.label })
        var unknown = selected.filter(function (id) {
            return !choices.some(function (choice) { return choice.id === id })
        })
        return known.concat(unknown)
    }
    readonly property string joinedLabels: checkedLabels.join(", ")
    readonly property real labelRoom: availableWidth - chevronMetrics.advanceWidth - 6
    readonly property string summary: {
        if (checkedLabels.length === 0)
            return allChoice.label
        if (checkedLabels.length === 1)
            return checkedLabels[0]
        return joinedMetrics.advanceWidth <= labelRoom
            ? joinedLabels : qsTr("%n selected", "", checkedLabels.length)
    }
    readonly property color hoverFill: theme.textReadsOn(theme.colors.selection)
                                       ? theme.colors.selection : "transparent"
    // The pointing hand follows the pointer only, never the keyboard focus.
    readonly property int pointerCursor: pointerArea.containsMouse ? Qt.PointingHandCursor : Qt.ArrowCursor

    function isChecked(id) {
        return id === "all" ? checkedLabels.length === 0 : selected.indexOf(id) >= 0
    }

    function openMenu() {
        menu.highlighted = 0
        rows.positionViewAtBeginning()
        menu.open()
    }

    function moveHighlight(delta) {
        menu.highlighted = Math.max(0, Math.min(choices.length - 1, menu.highlighted + delta))
        rows.positionViewAtIndex(menu.highlighted, ListView.Contain)
    }

    text: summary
    enterPresses: false
    // The same field height as the Material ComboBox the time range still uses.
    implicitHeight: control.Material.textFieldHeight
    onFilterActiveChanged: if (!filterActive) menu.close()
    onActiveFocusChanged: if (!activeFocus) menu.close()
    onClicked: menu.visible ? menu.close() : control.openMenu()

    // Space and Enter must reach this item, not the window's Space refresh shortcut.
    Keys.onShortcutOverride: function (event) {
        if (event.key === Qt.Key_Space || event.key === Qt.Key_Return || event.key === Qt.Key_Enter)
            event.accepted = true
    }
    Keys.onPressed: function (event) {
        var handled = true
        if (event.key === Qt.Key_Space || event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
            if (!menu.visible)
                control.openMenu()
            else if (menu.highlighted < choices.length)
                control.optionToggled(choices[menu.highlighted].id)
        } else if (event.key === Qt.Key_Down || event.key === Qt.Key_Up) {
            if (!menu.visible)
                control.openMenu()
            else
                control.moveHighlight(event.key === Qt.Key_Down ? 1 : -1)
        } else if (event.key === Qt.Key_Escape && menu.visible) {
            menu.close()
        } else {
            handled = false
        }
        event.accepted = handled
    }

    TextMetrics {
        id: chevronMetrics
        font: control.font
        text: "▾"
    }
    TextMetrics {
        id: joinedMetrics
        font: control.font
        text: control.joinedLabels
    }

    contentItem: RowLayout {
        spacing: 6
        Text {
            Layout.fillWidth: true
            text: control.text
            font: control.font
            color: control.ink
            elide: Text.ElideRight
            verticalAlignment: Text.AlignVCenter
        }
        Text {
            text: chevronMetrics.text
            font: control.font
            color: control.ink
        }
    }

    MouseArea {
        id: pointerArea
        anchors.fill: parent
        acceptedButtons: Qt.NoButton
        hoverEnabled: true
        cursorShape: control.pointerCursor
    }

    Popup {
        id: menu
        Binding { target: menu.enter; property: "enabled"; value: !preferences.reducedMotion }
        Binding { target: menu.exit; property: "enabled"; value: !preferences.reducedMotion }
        objectName: control.objectName + "Menu"
        parent: control
        y: control.height + 4
        width: Math.max(control.width, 220)
        padding: 6
        modal: false
        focus: false
        closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutsideParent
        property int highlighted: 0

        background: Rectangle {
            color: theme.background
            border.width: 1
            border.color: theme.colors.selection || theme.secondary
            radius: theme.radius
        }
        contentItem: ListView {
            id: rows
            objectName: control.objectName + "List"
            implicitHeight: Math.min(control.choices.length, control.visibleRows) * control.rowHeight
            clip: true
            interactive: control.choices.length > control.visibleRows
            model: control.choices
            delegate: Rectangle {
                id: row
                required property var modelData
                required property int index
                readonly property bool highlighted: index === menu.highlighted
                readonly property bool checked: control.isChecked(modelData.id)
                objectName: control.objectName + "Row"
                width: ListView.view.width
                height: control.rowHeight
                radius: 2
                color: highlighted ? control.hoverFill : "transparent"

                Accessible.role: Accessible.CheckBox
                Accessible.name: modelData.label
                Accessible.checkable: true
                Accessible.checked: checked

                Rectangle {
                    id: box
                    anchors.left: parent.left
                    anchors.leftMargin: 10
                    anchors.verticalCenter: parent.verticalCenter
                    width: 14
                    height: 14
                    radius: 2
                    color: "transparent"
                    border.width: 1
                    border.color: theme.foreground

                    Rectangle {
                        anchors.centerIn: parent
                        width: 8
                        height: 8
                        radius: 1
                        color: theme.foreground
                        visible: row.checked
                    }
                }

                Text {
                    anchors.left: box.right
                    anchors.leftMargin: 10
                    anchors.right: parent.right
                    anchors.rightMargin: 10
                    anchors.verticalCenter: parent.verticalCenter
                    objectName: control.objectName + "RowText"
                    text: row.modelData.label
                    font: control.font
                    color: theme.foreground
                    elide: Text.ElideRight
                }

                MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onEntered: menu.highlighted = row.index
                    onClicked: control.optionToggled(row.modelData.id)
                }
            }
        }
    }
}
