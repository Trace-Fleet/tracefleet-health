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
    // Left unset at 100%, so each control keeps the style's own size.
    Binding {
        target: win
        property: "font.pixelSize"
        when: preferences.textScale !== 100
        value: Math.round(14 * preferences.textScale / 100)
    }
    Shortcut { sequence: "?"; onActivated: help.opened ? help.close() : help.open() }
    Shortcut { sequence: "Q"; onActivated: Qt.quit() }
    Shortcut { sequence: "D"; onActivated: display.opened ? display.close() : display.open() }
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
    Shortcut {
        sequence: "F"
        onActivated: {
            backend.page = "fleet"
            backend.reloadFleet()
        }
    }
    Shortcut {
        sequence: "R"
        onActivated: {
            backend.page = "replay"
            backend.reloadReplay()
        }
    }
    Shortcut {
        sequence: "Left"
        enabled: backend.page === "replay"
        onActivated: backend.setReplayCursor(backend.replayCursor - 1)
    }
    Shortcut {
        sequence: "Right"
        enabled: backend.page === "replay"
        onActivated: backend.setReplayCursor(backend.replayCursor + 1)
    }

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

                PaletteButton {
                    id: boardTab
                    objectName: "boardTab"
                    text: qsTr("Board")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: backend.page = "board"
                    Binding {
                        target: boardTab
                        property: "checked"
                        value: backend.page === "board"
                    }
                }
                PaletteButton {
                    id: usageTab
                    objectName: "usageTab"
                    text: qsTr("Usage")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: {
                        backend.page = "usage"
                        backend.reloadUsage()
                    }
                    Binding {
                        target: usageTab
                        property: "checked"
                        value: backend.page === "usage"
                    }
                }
                PaletteButton {
                    id: sessionsTab
                    objectName: "sessionsTab"
                    text: qsTr("Sessions")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: {
                        backend.page = "sessions"
                        backend.reloadSessions()
                    }
                    Binding {
                        target: sessionsTab
                        property: "checked"
                        value: backend.page === "sessions"
                    }
                }
                PaletteButton {
                    id: fleetTab
                    objectName: "fleetTab"
                    text: qsTr("Fleet")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: {
                        backend.page = "fleet"
                        backend.reloadFleet()
                    }
                    Binding {
                        target: fleetTab
                        property: "checked"
                        value: backend.page === "fleet"
                    }
                }
                PaletteButton {
                    id: replayTab
                    objectName: "replayTab"
                    text: qsTr("Replay")
                    checkable: true
                    ButtonGroup.group: pageGroup
                    onClicked: {
                        backend.page = "replay"
                        backend.reloadReplay()
                    }
                    Binding {
                        target: replayTab
                        property: "checked"
                        value: backend.page === "replay"
                    }
                }
                Item { Layout.fillWidth: true }

                PaletteButton {
                    id: displayButton
                    objectName: "displayButton"
                    text: qsTr("Display")
                    focusPolicy: Qt.NoFocus
                    onClicked: display.opened ? display.close() : display.open()
                }
                PaletteButton {
                    id: refreshButton
                    objectName: "refreshButton"
                    text: qsTr("Refresh")
                    accented: true
                    focusPolicy: Qt.NoFocus
                    onClicked: backend.primaryAction()
                }
            }

            BoardView {
                objectName: "boardPage"
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: backend.page === "board"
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
                        FocusRing {}
                        font.pixelSize: Math.round(16 * preferences.textScale / 100)
                        Binding { target: vendorFilter.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
                        Binding { target: vendorFilter.popup.exit; property: "enabled"; value: !preferences.reducedMotion }
                        objectName: "vendorFilter"
                        Layout.preferredWidth: Math.round(180 * preferences.textScale / 100)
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
                        FocusRing {}
                        font.pixelSize: Math.round(16 * preferences.textScale / 100)
                        Binding { target: rangeFilter.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
                        Binding { target: rangeFilter.popup.exit; property: "enabled"; value: !preferences.reducedMotion }
                        objectName: "rangeFilter"
                        Layout.preferredWidth: Math.round(100 * preferences.textScale / 100)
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
                        FocusRing {}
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
                        FocusRing {}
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
                        FocusRing {}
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

                    FilterMenu {
                        id: sessionsVendorFilter
                        objectName: "sessionsVendorFilter"
                        Layout.preferredWidth: Math.round(180 * preferences.textScale / 100)
                        choices: backend.sessionsProviderChoices
                        selected: backend.sessionsProviders
                        filterActive: backend.page === "sessions" && backend.selectedSessionId === ""
                        onOptionToggled: function (id) { backend.toggleSessionsProvider(id) }
                    }

                    FilterMenu {
                        id: sessionsStatusFilter
                        objectName: "sessionsStatusFilter"
                        Layout.preferredWidth: Math.round(160 * preferences.textScale / 100)
                        choices: backend.sessionsStatusChoices
                        selected: backend.sessionsStatuses
                        filterActive: backend.page === "sessions" && backend.selectedSessionId === ""
                        onOptionToggled: function (id) { backend.toggleSessionsStatus(id) }
                    }

                    ComboBox {
                        id: sessionsRangeFilter
                        FocusRing {}
                        font.pixelSize: Math.round(16 * preferences.textScale / 100)
                        Binding { target: sessionsRangeFilter.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
                        Binding { target: sessionsRangeFilter.popup.exit; property: "enabled"; value: !preferences.reducedMotion }
                        objectName: "sessionsRangeFilter"
                        Layout.preferredWidth: Math.round(100 * preferences.textScale / 100)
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

            ColumnLayout {
                objectName: "fleetPage"
                Layout.fillWidth: true
                Layout.fillHeight: true
                spacing: 12
                visible: backend.page === "fleet"

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    ComboBox {
                        id: fleetWindow
                        FocusRing {}
                        font.pixelSize: Math.round(16 * preferences.textScale / 100)
                        Binding { target: fleetWindow.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
                        Binding { target: fleetWindow.popup.exit; property: "enabled"; value: !preferences.reducedMotion }
                        objectName: "fleetWindow"
                        Layout.preferredWidth: Math.round(100 * preferences.textScale / 100)
                        model: backend.mapWindows
                        onActivated: backend.mapWindow = currentText
                        Binding {
                            target: fleetWindow
                            property: "currentIndex"
                            value: Math.max(0, backend.mapWindows.indexOf(backend.mapWindow))
                        }
                    }

                    Item { Layout.fillWidth: true }
                }

                FleetMapView {
                    objectName: "fleetMap"
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    map: backend.fleet
                    errorText: backend.fleetError
                    detailText: backend.fleetDetail
                }
            }

            ReplayView {
                objectName: "replayPage"
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: backend.page === "replay"
            }

        }
    }

    Popup {
        id: help
        Binding { target: help.enter; property: "enabled"; value: !preferences.reducedMotion }
        Binding { target: help.exit; property: "enabled"; value: !preferences.reducedMotion }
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
                    { keys: "F", action: qsTr("Show the fleet map") },
                    { keys: "R", action: qsTr("Show replay") },
                    { keys: "←  →", action: qsTr("Step the replay") },
                    { keys: "D", action: qsTr("Display and accessibility") },
                    { keys: "?", action: qsTr("Show or hide the shortcuts") },
                    { keys: "Q", action: qsTr("Quit") }
                ]
                delegate: RowLayout {
                    required property var modelData
                    spacing: 24

                    Label {
                        Layout.preferredWidth: Math.round(64 * preferences.textScale / 100)
                        text: modelData.keys
                        color: theme.accent
                        font.bold: true
                    }
                    Label { text: modelData.action }
                }
            }
        }
    }
    Popup {
        id: display
        Binding { target: display.enter; property: "enabled"; value: !preferences.reducedMotion }
        Binding { target: display.exit; property: "enabled"; value: !preferences.reducedMotion }
        objectName: "display"
        anchors.centerIn: Overlay.overlay
        width: Math.min(win.width - 48, Math.round(440 * preferences.textScale / 100))
        height: Math.min(implicitHeight, win.height - 48)
        contentHeight: displayColumn.implicitHeight
        modal: true
        focus: true
        padding: 24
        background: Rectangle {
            color: theme.background
            border.color: preferences.strongBorders ? theme.foreground : theme.colors.selection
            border.width: preferences.strongBorders ? 2 : 1
            radius: theme.radius
        }
        component SettingSwitch: Switch {
            id: setting
            property bool value
            property var apply
            Layout.fillWidth: true
            checked: value
            // Toggling assigns checked; re-arm the binding so a reload, or a save that failed, shows the saved value.
            onToggled: {
                apply(checked)
                checked = Qt.binding(function () { return setting.value })
            }
            font.pixelSize: Math.round(14 * preferences.textScale / 100)
            Material.accent: theme.accent
            contentItem: Text {
                leftPadding: setting.mirrored ? 0 : setting.indicator.width + setting.spacing
                rightPadding: setting.mirrored ? setting.indicator.width + setting.spacing : 0
                text: setting.text
                font: setting.font
                color: theme.foreground
                wrapMode: Text.Wrap
                verticalAlignment: Text.AlignVCenter
            }
        }
        Flickable {
            id: displayScroll
            objectName: "displayScroll"
            anchors.fill: parent
            clip: true
            contentWidth: width
            contentHeight: displayColumn.implicitHeight
            boundsBehavior: Flickable.StopAtBounds
            ScrollBar.vertical: ScrollBar { policy: displayScroll.contentHeight > displayScroll.height ? ScrollBar.AlwaysOn : ScrollBar.AsNeeded }

            function ensureVisible(item) {
                const top = item.mapToItem(displayColumn, 0, 0).y
                const bottom = top + item.height
                if (top < contentY)
                    contentY = Math.max(0, top - 8)
                else if (bottom > contentY + height)
                    contentY = Math.min(Math.max(0, contentHeight - height), bottom - height + 8)
            }

            function isInside(item) {
                for (let step = item; step; step = step.parent)
                    if (step === displayColumn)
                        return true
                return false
            }

            Connections {
                target: win
                function onActiveFocusItemChanged() {
                    const focused = win.activeFocusItem
                    if (display.visible && focused && displayScroll.isInside(focused))
                        displayScroll.ensureVisible(focused)
                }
            }

            ColumnLayout {
                id: displayColumn
                width: displayScroll.width - (displayScroll.contentHeight > displayScroll.height ? 16 : 0)
                spacing: 12
                LayoutMirroring.enabled: win.rightToLeft
                LayoutMirroring.childrenInherit: true
                Label {
                    text: qsTr("Display & accessibility")
                    font.pixelSize: Math.round(18 * preferences.textScale / 100)
                    font.bold: true
                    color: theme.foreground
                }
                Label {
                    text: qsTr("Palette")
                    font.bold: true
                    color: theme.foreground
                }
                PaletteComboBox {
                    objectName: "paletteChoice"
                    Layout.fillWidth: true
                    implicitHeight: Math.round(48 * preferences.textScale / 100)
                    menuName: "paletteChoiceMenu"
                    rowName: "paletteChoiceRow"
                    entries: [
                        { id: "default", title: qsTr("Theme default"), note: qsTr("The colours of your Omarchy theme") },
                        { id: "colorblind", title: qsTr("Colorblind-safe"), note: qsTr("Blue, amber and magenta, never red against green") },
                        { id: "high-contrast", title: qsTr("High contrast"), note: qsTr("Black and white surfaces with the strongest status colours") }
                    ]
                    subtitleOf: function (entry) { return entry.note }
                    selected: preferences.palette
                    onPicked: function (key) { preferences.palette = key }
                }
                Label {
                    text: qsTr("Text size")
                    font.bold: true
                    color: theme.foreground
                }
                RowLayout {
                    spacing: 8
                    Repeater {
                        model: [100, 115, 130]
                        delegate: PaletteButton {
                            required property int modelData
                            objectName: "textScale" + modelData
                            text: qsTr("%1%").arg(modelData)
                            checked: preferences.textScale === modelData
                            onClicked: preferences.textScale = modelData
                        }
                    }
                }
                SettingSwitch {
                    objectName: "strongBordersSwitch"
                    text: qsTr("Stronger card and badge borders")
                    value: preferences.strongBorders
                    apply: function (on) { preferences.strongBorders = on }
                }
                SettingSwitch {
                    objectName: "focusRingsSwitch"
                    text: qsTr("Visible keyboard focus rings")
                    value: preferences.focusRings
                    apply: function (on) { preferences.focusRings = on }
                }
                SettingSwitch {
                    objectName: "reducedMotionSwitch"
                    text: qsTr("Calm motion: no sliding or fading")
                    value: preferences.reducedMotion
                    apply: function (on) { preferences.reducedMotion = on }
                }
                SettingSwitch {
                    objectName: "autoHideSwitch"
                    text: qsTr("Hide the top-bar icon while every provider is healthy")
                    value: preferences.autoHideWhenHealthy
                    apply: function (on) { preferences.autoHideWhenHealthy = on }
                }
                Label {
                    Layout.fillWidth: true
                    text: qsTr("Saved for this app and the Omarchy top bar.")
                    wrapMode: Text.Wrap
                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    color: theme.secondary
                }
                Label {
                    objectName: "displaySaveError"
                    Layout.fillWidth: true
                    visible: preferences.saveFailed
                    text: qsTr("Could not save %1. The setting was not changed.").arg(preferences.path)
                    wrapMode: Text.WrapAnywhere
                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    font.bold: true
                    color: theme.severityInk("urgent")
                }
            }
        }
    }
}
