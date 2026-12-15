import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

ApplicationWindow {
    id: win
    width: 960
    height: 680
    minimumWidth: 640
    minimumHeight: 460
    visible: true
    title: "Fleet Health"
    color: theme.background

    Material.theme: theme.light ? Material.Light : Material.Dark
    Material.accent: theme.accent
    Material.background: theme.background
    Material.foreground: theme.foreground

    readonly property bool rightToLeft: Qt.application.layoutDirection === Qt.RightToLeft

    Shortcut { sequence: "?"; onActivated: help.opened ? help.close() : help.open() }
    Shortcut { sequence: "Q"; onActivated: Qt.quit() }
    Shortcut { sequence: "Space"; onActivated: backend.primaryAction() }

    Item {
        anchors.fill: parent
        LayoutMirroring.enabled: win.rightToLeft
        LayoutMirroring.childrenInherit: true

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: 24
            spacing: 16

            Label {
                objectName: "summary"
                Layout.fillWidth: true
                text: backend.summary
                font.pixelSize: 22
                wrapMode: Text.Wrap
                visible: text !== ""
            }

            Label {
                objectName: "empty"
                Layout.fillWidth: true
                visible: backend.providers.length === 0 && backend.error === ""
                text: qsTr("No provider is reporting.")
                color: theme.colors.muted || theme.foreground
                wrapMode: Text.Wrap
            }

            Label {
                objectName: "error"
                Layout.fillWidth: true
                visible: backend.error !== ""
                text: backend.error
                color: theme.colors.red || theme.foreground
                wrapMode: Text.Wrap
            }

            Label {
                objectName: "detail"
                Layout.fillWidth: true
                visible: backend.detail !== ""
                text: backend.detail
                wrapMode: Text.Wrap
                color: theme.colors.muted || theme.foreground
            }

            ListView {
                objectName: "providers"
                Layout.fillWidth: true
                Layout.fillHeight: true
                clip: true
                spacing: 8
                model: backend.providers

                delegate: Item {
                    required property var modelData
                    width: ListView.view.width
                    height: 64

                    Column {
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 4

                        Label {
                            objectName: "providerName"
                            width: parent.width
                            text: modelData.name + "  ·  " + modelData.pill
                            elide: Text.ElideRight
                            font.pixelSize: 18
                        }
                        Label {
                            width: parent.width
                            text: modelData.sentence
                            elide: Text.ElideRight
                            color: theme.colors.muted || theme.foreground
                        }
                    }
                }
            }

            Button {
                id: refreshButton
                objectName: "refreshButton"
                Layout.alignment: Qt.AlignHCenter
                text: qsTr("Refresh")
                highlighted: true
                Material.roundedScale: theme.radius
                focusPolicy: Qt.NoFocus
                onClicked: backend.primaryAction()
                contentItem: Label {
                    text: refreshButton.text
                    font: refreshButton.font
                    color: theme.accentForeground
                    horizontalAlignment: Text.AlignHCenter
                    verticalAlignment: Text.AlignVCenter
                }
            }
        }
    }

    Popup {
        id: help
        objectName: "help"
        anchors.centerIn: Overlay.overlay
        modal: true
        focus: true
        padding: 24
        background: Rectangle {
            color: theme.background
            border.color: theme.colors.selection
            radius: theme.radius
        }

        ColumnLayout {
            spacing: 8
            LayoutMirroring.enabled: win.rightToLeft
            LayoutMirroring.childrenInherit: true

            Repeater {
                model: [
                    { keys: "Space", action: qsTr("Refresh the board") },
                    { keys: "?", action: qsTr("Show or hide the shortcuts") },
                    { keys: "Q", action: qsTr("Quit") }
                ]
                delegate: RowLayout {
                    required property var modelData
                    spacing: 24

                    Label {
                        Layout.preferredWidth: 64
                        text: modelData.keys
                        color: theme.accent
                        font.bold: true
                    }
                    Label { text: modelData.action }
                }
            }
        }
    }
}
