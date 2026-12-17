import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

ApplicationWindow {
    id: win
    width: 960
    height: 720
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
    property string confirmingProviderId: ""

    Shortcut { sequence: "?"; onActivated: help.opened ? help.close() : help.open() }
    Shortcut { sequence: "Q"; onActivated: Qt.quit() }
    Shortcut { sequence: "Space"; onActivated: backend.primaryAction() }
    Shortcut { sequence: "B"; onActivated: backend.page = "board" }
    Shortcut {
        sequence: "U"
        onActivated: {
            backend.page = "usage"
            backend.reloadUsage()
        }
    }
    Shortcut {
        sequence: "S"
        onActivated: {
            backend.page = "sessions"
            backend.reloadSessions()
        }
    }
    Shortcut {
        sequence: "Escape"
        enabled: backend.page === "sessions" && backend.selectedSessionId !== ""
        onActivated: backend.closeSession()
    }
    Shortcut { sequence: "1"; enabled: backend.page === "usage"; onActivated: backend.usageMetric = "cost" }
    Shortcut { sequence: "2"; enabled: backend.page === "usage"; onActivated: backend.usageMetric = "tokens" }
    Shortcut { sequence: "3"; enabled: backend.page === "usage"; onActivated: backend.usageMetric = "limits" }

    Item {
        anchors.fill: parent
        LayoutMirroring.enabled: win.rightToLeft
        LayoutMirroring.childrenInherit: true

        ColumnLayout {
            anchors.fill: parent
            anchors.margins: 24
            spacing: 16

            RowLayout {
                Layout.fillWidth: true
                spacing: 8

                ButtonGroup { id: pageGroup; exclusive: true }

                Button {
                    id: boardTab
                    objectName: "boardTab"
                    text: qsTr("Board")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: backend.page = "board"
                    Material.roundedScale: theme.radius
                    Binding {
                        target: boardTab
                        property: "checked"
                        value: backend.page === "board"
                    }
                }
                Button {
                    id: usageTab
                    objectName: "usageTab"
                    text: qsTr("Usage")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: {
                        backend.page = "usage"
                        backend.reloadUsage()
                    }
                    Material.roundedScale: theme.radius
                    Binding {
                        target: usageTab
                        property: "checked"
                        value: backend.page === "usage"
                    }
                }
                Button {
                    id: sessionsTab
                    objectName: "sessionsTab"
                    text: qsTr("Sessions")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: {
                        backend.page = "sessions"
                        backend.reloadSessions()
                    }
                    Material.roundedScale: theme.radius
                    Binding {
                        target: sessionsTab
                        property: "checked"
                        value: backend.page === "sessions"
                    }
                }
                Item { Layout.fillWidth: true }
            }

            ColumnLayout {
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 16
                visible: backend.page === "board"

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

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    visible: backend.preference.provider !== undefined && backend.preference.provider !== ""

                    Label {
                        objectName: "preference"
                        Layout.fillWidth: true
                        text: qsTr("Chief-of-staff prefers %1").arg(backend.providerLabel(backend.preference.provider || ""))
                        wrapMode: Text.Wrap
                    }

                    Button {
                        objectName: "clearPreference"
                        text: qsTr("Clear")
                        Material.roundedScale: theme.radius
                        onClicked: backend.clearPreference()
                    }
                }

                Label {
                    objectName: "preferenceError"
                    Layout.fillWidth: true
                    visible: backend.preferenceError !== ""
                    text: backend.preferenceError
                    color: theme.colors.red || theme.foreground
                    wrapMode: Text.Wrap
                }

                ListView {
                    objectName: "providers"
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    clip: true
                    spacing: 8
                    model: backend.providers

                    delegate: Item {
                        id: providerRow
                        required property var modelData
                        readonly property bool confirming: win.confirmingProviderId !== "" && win.confirmingProviderId === (modelData.id || "")
                        width: ListView.view.width
                        height: Math.max(64, cardColumn.implicitHeight + 12)

                        Column {
                            id: cardColumn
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
                            Label {
                                width: parent.width
                                visible: modelData.hint !== undefined && modelData.hint !== ""
                                text: modelData.hint || ""
                                wrapMode: Text.Wrap
                                color: theme.colors.muted || theme.foreground
                            }
                            RowLayout {
                                visible: modelData.switchTo && modelData.switchTo.length > 0 && !providerRow.confirming
                                spacing: 8

                                Button {
                                    objectName: "switchProvider"
                                    text: qsTr("Switch")
                                    Material.roundedScale: theme.radius
                                    onClicked: win.confirmingProviderId = modelData.id || ""
                                }
                            }
                            Column {
                                objectName: "switchConfirm"
                                visible: providerRow.confirming
                                width: parent.width
                                spacing: 4

                                Label {
                                    width: parent.width
                                    text: qsTr("Confirm switch to %1").arg(modelData.switchTo && modelData.switchTo.length > 0 ? modelData.switchTo[0].name : "")
                                    wrapMode: Text.Wrap
                                }
                                RowLayout {
                                    spacing: 8

                                    Button {
                                        objectName: "confirmSwitch"
                                        text: qsTr("Switch")
                                        enabled: modelData.switchTo && modelData.switchTo.length > 0
                                        Material.roundedScale: theme.radius
                                        onClicked: {
                                            if (modelData.switchTo && modelData.switchTo.length > 0)
                                                backend.switchProvider(modelData.id || "", modelData.switchTo[0].id, modelData.hint || "")
                                            win.confirmingProviderId = ""
                                        }
                                    }
                                    Button {
                                        objectName: "cancelSwitch"
                                        text: qsTr("Cancel")
                                        Material.roundedScale: theme.radius
                                        onClicked: win.confirmingProviderId = ""
                                    }
                                }
                            }
                        }
                    }
                }
            }

            ColumnLayout {
                objectName: "usagePage"
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 12
                visible: backend.page === "usage"

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    ComboBox {
                        id: vendorFilter
                        objectName: "vendorFilter"
                        Layout.preferredWidth: 180
                        model: backend.usageProviderChoices
                        textRole: "label"
                        valueRole: "id"
                        onActivated: backend.usageProvider = currentValue
                        Binding {
                            target: vendorFilter
                            property: "currentIndex"
                            value: {
                                for (var i = 0; i < backend.usageProviderChoices.length; i++)
                                    if (backend.usageProviderChoices[i].id === backend.usageProvider)
                                        return i
                                return 0
                            }
                        }
                    }

                    ComboBox {
                        id: rangeFilter
                        objectName: "rangeFilter"
                        Layout.preferredWidth: 100
                        model: backend.usageRanges
                        onActivated: backend.usageRange = currentText
                        Binding {
                            target: rangeFilter
                            property: "currentIndex"
                            value: Math.max(0, backend.usageRanges.indexOf(backend.usageRange))
                        }
                    }

                    ButtonGroup { id: metricGroup; exclusive: true }

                    Button {
                        id: costMetric
                        objectName: "costMetric"
                        text: qsTr("Cost")
                        checkable: true
                        ButtonGroup.group: metricGroup
                        onClicked: backend.usageMetric = "cost"
                        Material.roundedScale: theme.radius
                        Binding {
                            target: costMetric
                            property: "checked"
                            value: backend.usageMetric === "cost"
                        }
                    }
                    Button {
                        id: tokensMetric
                        objectName: "tokensMetric"
                        text: qsTr("Tokens")
                        checkable: true
                        ButtonGroup.group: metricGroup
                        onClicked: backend.usageMetric = "tokens"
                        Material.roundedScale: theme.radius
                        Binding {
                            target: tokensMetric
                            property: "checked"
                            value: backend.usageMetric === "tokens"
                        }
                    }
                    Button {
                        id: limitsMetric
                        objectName: "limitsMetric"
                        text: qsTr("Limits")
                        checkable: true
                        ButtonGroup.group: metricGroup
                        onClicked: backend.usageMetric = "limits"
                        Material.roundedScale: theme.radius
                        Binding {
                            target: limitsMetric
                            property: "checked"
                            value: backend.usageMetric === "limits"
                        }
                    }
                    Item { Layout.fillWidth: true }
                }

                UsageView {
                    objectName: "usageView"
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    usage: backend.usage
                    metric: backend.usageMetric
                    usageError: backend.usageError
                    usageDetail: backend.usageDetail
                    lightSurface: theme.light
                }
            }

            ColumnLayout {
                objectName: "sessionsPage"
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 12
                visible: backend.page === "sessions"

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    visible: backend.selectedSessionId === ""

                    ComboBox {
                        id: sessionsVendorFilter
                        objectName: "sessionsVendorFilter"
                        Layout.preferredWidth: 180
                        model: backend.sessionsProviderChoices
                        textRole: "label"
                        valueRole: "id"
                        onActivated: backend.sessionsProvider = currentValue
                        Binding {
                            target: sessionsVendorFilter
                            property: "currentIndex"
                            value: {
                                for (var i = 0; i < backend.sessionsProviderChoices.length; i++)
                                    if (backend.sessionsProviderChoices[i].id === backend.sessionsProvider)
                                        return i
                                return 0
                            }
                        }
                    }

                    ComboBox {
                        id: sessionsStatusFilter
                        objectName: "sessionsStatusFilter"
                        Layout.preferredWidth: 160
                        model: backend.sessionsStatusChoices
                        textRole: "label"
                        valueRole: "id"
                        onActivated: backend.sessionsStatus = currentValue
                        Binding {
                            target: sessionsStatusFilter
                            property: "currentIndex"
                            value: {
                                for (var i = 0; i < backend.sessionsStatusChoices.length; i++)
                                    if (backend.sessionsStatusChoices[i].id === backend.sessionsStatus)
                                        return i
                                return 0
                            }
                        }
                    }

                    ComboBox {
                        id: sessionsRangeFilter
                        objectName: "sessionsRangeFilter"
                        Layout.preferredWidth: 100
                        model: backend.sessionsRanges
                        onActivated: backend.sessionsRange = currentText
                        Binding {
                            target: sessionsRangeFilter
                            property: "currentIndex"
                            value: Math.max(0, backend.sessionsRanges.indexOf(backend.sessionsRange))
                        }
                    }

                    Item { Layout.fillWidth: true }
                }

                SessionsView {
                    objectName: "sessionsView"
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    sessionsPayload: backend.sessions
                    sessionsError: backend.sessionsError
                    sessionsDetail: backend.sessionsDetail
                    selectedSessionId: backend.selectedSessionId
                    sessionDetail: backend.sessionDetail
                    sessionDetailError: backend.sessionDetailError
                    sessionDetailDetail: backend.sessionDetailDetail
                    lightSurface: theme.light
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
                    { keys: "B", action: qsTr("Show the board") },
                    { keys: "U", action: qsTr("Show usage") },
                    { keys: "S", action: qsTr("Show sessions") },
                    { keys: "Esc", action: qsTr("Back to sessions") },
                    { keys: "1", action: qsTr("Usage cost") },
                    { keys: "2", action: qsTr("Usage tokens") },
                    { keys: "3", action: qsTr("Usage limits") },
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
