import QtQuick
import QtQuick.Controls

// A picker whose rows carry a title and a line below it. The caller owns the
// selection: it sets `selected` and answers `picked`.
ComboBox {
    id: picker
    FocusRing {}
    font.pixelSize: Math.round(16 * preferences.textScale / 100)
    Binding { target: picker.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
    Binding { target: picker.popup.exit; property: "enabled"; value: !preferences.reducedMotion }

    property var entries: []
    property string keyRole: "id"
    property string selected: ""
    property var subtitleOf: function (entry) { return "" }
    property string rowName: ""
    property string menuName: ""
    readonly property int selectedIndex: entries.findIndex(function (entry) { return entry[keyRole] === selected })

    signal picked(string key)

    implicitHeight: 40
    model: entries
    textRole: "title"
    valueRole: keyRole
    displayText: selectedIndex >= 0 ? entries[selectedIndex].title : "–"
    onActivated: picked(currentValue)

    Binding {
        target: picker
        property: "currentIndex"
        value: picker.selectedIndex
    }

    background: Rectangle {
        radius: theme.radius
        color: theme.background
        border.width: picker.visualFocus || picker.popup.visible ? 2 : 1
        border.color: picker.visualFocus || picker.popup.visible ? theme.foreground : theme.secondary
    }
    indicator: Text {
        x: picker.mirrored ? 12 : picker.width - width - 12
        y: (picker.height - height) / 2
        text: "▾"
        font: picker.font
        color: theme.foreground
    }
    contentItem: Text {
        leftPadding: picker.mirrored ? 28 : 12
        rightPadding: picker.mirrored ? 12 : 28
        text: picker.displayText
        textFormat: Text.PlainText
        font: picker.font
        color: theme.foreground
        elide: Text.ElideRight
        verticalAlignment: Text.AlignVCenter
    }
    delegate: ItemDelegate {
        id: row
        required property var modelData
        required property int index
        objectName: picker.rowName
        width: ListView.view ? ListView.view.width : 0
        highlighted: picker.highlightedIndex === index
        Accessible.name: modelData.title
        Accessible.description: picker.subtitleOf(modelData)
        background: Rectangle {
            radius: theme.radius
            color: theme.background
            border.width: row.highlighted ? 2 : 0
            border.color: theme.foreground
        }
        contentItem: Column {
            Text {
                width: parent.width
                text: row.modelData.title
                textFormat: Text.PlainText
                font: picker.font
                color: theme.foreground
                elide: Text.ElideRight
            }
            Text {
                width: parent.width
                text: picker.subtitleOf(row.modelData)
                textFormat: Text.PlainText
                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                color: theme.boardNote
                elide: Text.ElideMiddle
            }
        }
    }
    popup: Popup {
        objectName: picker.menuName
        y: picker.height + 4
        width: picker.width
        padding: 6
        background: Rectangle {
            color: theme.background
            border.width: 1
            border.color: theme.foreground
            radius: theme.radius
        }
        contentItem: ListView {
            implicitHeight: Math.min(contentHeight, 220)
            clip: true
            model: picker.delegateModel
            currentIndex: picker.highlightedIndex
        }
    }
}
