import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

Item {
    id: root
    property var sessionsPayload: ({})
    property string sessionsError: ""
    property string sessionsDetail: ""
    property string selectedSessionId: ""
    property var sessionDetail: ({})
    property string sessionDetailError: ""
    property string sessionDetailDetail: ""
    property bool lightSurface: false

    readonly property var rows: sessionsPayload.sessions || []
    readonly property int sessionCount: Number(sessionsPayload.sessionCount || 0)
    readonly property bool showingTimeline: selectedSessionId !== ""
    readonly property var timelineCalls: sessionDetail.calls || []
    readonly property real timelineSpanMs: Math.max(1, Number(sessionDetail.durationMs || 0))
    readonly property int colGap: 16
    readonly property int providerW: 136
    readonly property int statusW: 96
    readonly property int durationW: 88
    readonly property int tokensW: 104
    readonly property int costW: 96
    readonly property int errorsW: 72
    readonly property int startedW: Math.max(210, Math.ceil(startedMetrics.width) + 16)
    readonly property int fixedWidth: providerW + statusW + startedW + durationW + tokensW + costW + errorsW + colGap * 7
    readonly property int columnFloor: fixedWidth + 120
    readonly property int viewport: scroll.availableWidth > 1 ? scroll.availableWidth : width
    readonly property int tableWidth: Math.max(viewport, columnFloor)
    readonly property int modelColumn: tableWidth - fixedWidth
    readonly property color sessionHoverFill: theme.textReadsOn(theme.colors.selection)
                                              ? theme.colors.selection : "transparent"

    function formatTokens(n) {
        return Number(n || 0).toLocaleString(Qt.locale(), "f", 0)
    }

    function formatUsd(n) {
        return "$" + Number(n || 0).toLocaleString(Qt.locale(), "f", 2)
    }

    function formatDuration(ms) {
        if (ms === null || ms === undefined || ms === "" || !Number.isFinite(Number(ms)))
            return qsTr("unknown")
        var value = Math.max(0, Number(ms))
        if (value < 1000)
            return Math.round(value) + "ms"
        var total = Math.floor(value / 1000)
        var hours = Math.floor(total / 3600)
        var minutes = Math.floor((total % 3600) / 60)
        var seconds = total % 60
        if (hours > 0)
            return hours + "h " + minutes + "m"
        if (minutes > 0)
            return minutes + "m " + seconds + "s"
        return seconds + "s"
    }

    function formatOffset(ms) {
        if (ms === null || ms === undefined || ms === "" || !Number.isFinite(Number(ms)))
            return qsTr("unknown")
        var value = Math.max(0, Number(ms))
        if (value < 1000)
            return "+" + Math.round(value) + "ms"
        var total = Math.floor(value / 1000)
        var minutes = Math.floor(total / 60)
        var seconds = total % 60
        if (minutes > 0)
            return "+" + minutes + "m " + seconds + "s"
        return "+" + seconds + "s"
    }

    function formatStart(ms) {
        if (!ms)
            return qsTr("unknown")
        return Qt.formatDateTime(new Date(Number(ms)), Qt.DefaultLocaleShortDate)
    }

    function costLabel(row) {
        if (!row || !row.cost || row.cost.kind === "unpriced")
            return qsTr("unpriced")
        return formatUsd(row.cost.usd)
    }

    function unpricedHint(row) {
        if (!row)
            return ""
        var unpriced = Number(row.unpricedTokens || 0)
        if (!row.cost || row.cost.kind === "unpriced" || unpriced <= 0)
            return ""
        return formatTokens(unpriced) + " " + qsTr("unpriced")
    }

    function readable(color) {
        var palette = theme.colors
        var secondary = theme.secondary
        if (theme.contrastOn(color) >= 4.5)
            return color
        return secondary && theme.contrastOn(secondary) >= 4.5 ? secondary : theme.foreground
    }

    function statusColor(status) {
        var palette = theme.colors
        if (status === "failed")
            return readable(palette.red || theme.accent)
        if (status === "stuck")
            return readable(palette.yellow || theme.accent)
        if (status === "running")
            return readable(palette.green || theme.accent)
        return theme.secondary
    }

    function barWidth(call, trackWidth) {
        var minWidth = 2
        if (!(trackWidth > 0))
            return minWidth
        var duration = Number(call.durationMs)
        if (!(duration > 0))
            return minWidth
        return Math.max(minWidth, (duration / root.timelineSpanMs) * trackWidth)
    }

    function barX(call, trackWidth) {
        var minWidth = 2
        if (!(trackWidth > 0))
            return 0
        var offset = Number(call.startOffsetMs || 0)
        var x = Math.max(0, (offset / root.timelineSpanMs) * trackWidth)
        var width = root.barWidth(call, trackWidth)
        return Math.min(x, Math.max(0, trackWidth - width))
    }

    component ProviderMark: Item {
        id: mark
        property string iconId: ""
        property string fallback: "?"
        width: 20
        height: 20
        property var candidates: backend.iconCandidates(iconId, root.lightSurface)
        property int candidateIndex: 0
        onIconIdChanged: candidateIndex = 0

        Image {
            id: markImage
            anchors.fill: parent
            source: mark.candidateIndex < mark.candidates.length ? mark.candidates[mark.candidateIndex] : ""
            fillMode: Image.PreserveAspectFit
            sourceSize.width: 40
            sourceSize.height: 40
            onStatusChanged: if (status === Image.Error && mark.candidateIndex < mark.candidates.length)
                Qt.callLater(function() { mark.candidateIndex++ })
        }

        Label {
            anchors.centerIn: parent
            visible: markImage.status !== Image.Ready
            text: mark.fallback
            font.pixelSize: 12
            color: theme.foreground
        }
    }

    TextMetrics {
        id: startedMetrics
        font.pixelSize: 14
        text: "12/17/2099, 12:59:59 PM"
    }

    ScrollView {
        id: scroll
        anchors.fill: parent
        clip: true
        objectName: "sessionScroll"
        contentWidth: root.tableWidth

        ColumnLayout {
            width: Math.max(scroll.availableWidth, root.tableWidth)
            spacing: 16

            // --- Session list ---
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 16
                visible: !root.showingTimeline

                Label {
                    objectName: "sessionsError"
                    Layout.fillWidth: true
                    visible: root.sessionsError !== ""
                    text: root.sessionsError
                    color: theme.colors.red || theme.foreground
                    wrapMode: Text.Wrap
                }

                Label {
                    objectName: "sessionsDetail"
                    Layout.fillWidth: true
                    visible: root.sessionsDetail !== ""
                    text: root.sessionsDetail
                    color: theme.secondary
                    wrapMode: Text.Wrap
                }

                Label {
                    objectName: "sessionsHeadline"
                    Layout.fillWidth: true
                    visible: root.sessionsError === ""
                    text: qsTr("%n sessions", "", root.sessionCount)
                    font.pixelSize: 26
                    wrapMode: Text.Wrap
                }

                Label {
                    objectName: "sessionsEmpty"
                    Layout.fillWidth: true
                    visible: root.sessionsError === "" && root.rows.length === 0
                    text: qsTr("No sessions in this range.")
                    color: theme.secondary
                    wrapMode: Text.Wrap
                }

                ColumnLayout {
                    objectName: "sessionTable"
                    Layout.fillWidth: true
                    Layout.preferredWidth: root.tableWidth
                    spacing: 0
                    visible: root.rows.length > 0

                    RowLayout {
                        Layout.fillWidth: true
                        Layout.preferredWidth: root.tableWidth
                        spacing: root.colGap
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.providerW
                            Layout.minimumWidth: root.providerW
                            Layout.maximumWidth: root.providerW
                            text: qsTr("Provider")
                            color: theme.secondary
                            font.pixelSize: 12
                            elide: Text.ElideRight
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.modelColumn
                            Layout.minimumWidth: root.modelColumn
                            Layout.maximumWidth: root.modelColumn
                            text: qsTr("Model")
                            color: theme.secondary
                            font.pixelSize: 12
                            elide: Text.ElideRight
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.statusW
                            Layout.minimumWidth: root.statusW
                            Layout.maximumWidth: root.statusW
                            text: qsTr("Status")
                            color: theme.secondary
                            font.pixelSize: 12
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.startedW
                            Layout.minimumWidth: root.startedW
                            Layout.maximumWidth: root.startedW
                            text: qsTr("Started")
                            color: theme.secondary
                            font.pixelSize: 12
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.durationW
                            Layout.minimumWidth: root.durationW
                            Layout.maximumWidth: root.durationW
                            text: qsTr("Duration")
                            color: theme.secondary
                            font.pixelSize: 12
                            horizontalAlignment: Text.AlignRight
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.tokensW
                            Layout.minimumWidth: root.tokensW
                            Layout.maximumWidth: root.tokensW
                            text: qsTr("Tokens")
                            color: theme.secondary
                            font.pixelSize: 12
                            horizontalAlignment: Text.AlignRight
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.costW
                            Layout.minimumWidth: root.costW
                            Layout.maximumWidth: root.costW
                            text: qsTr("Cost")
                            color: theme.secondary
                            font.pixelSize: 12
                            horizontalAlignment: Text.AlignRight
                        }
                        Label {
                            objectName: "sessionColumnHeader"
                            Layout.preferredWidth: root.errorsW
                            Layout.minimumWidth: root.errorsW
                            Layout.maximumWidth: root.errorsW
                            text: qsTr("Errors")
                            color: theme.secondary
                            font.pixelSize: 12
                            horizontalAlignment: Text.AlignRight
                        }
                    }

                    Repeater {
                        model: root.rows
                        delegate: Item {
                            id: sessionItem
                            objectName: "sessionItem"
                            required property var modelData
                            Layout.fillWidth: true
                            Layout.preferredWidth: root.tableWidth
                            implicitHeight: sessionCells.implicitHeight + 14
                            activeFocusOnTab: true
                            Accessible.role: Accessible.ListItem
                            Accessible.name: (modelData.model || "") + " " + backend.sessionStatusLabel(modelData.status || "")
                            Keys.onReturnPressed: backend.openSession(modelData.id || "")
                            Keys.onEnterPressed: backend.openSession(modelData.id || "")

                            Rectangle {
                                anchors.fill: parent
                                color: sessionHover.containsMouse || sessionItem.activeFocus
                                       ? root.sessionHoverFill : "transparent"
                            }
                            Rectangle {
                                objectName: "sessionFocusMark"
                                visible: sessionItem.activeFocus
                                width: 3
                                anchors.left: parent.left
                                anchors.top: parent.top
                                anchors.bottom: parent.bottom
                                color: theme.foreground
                            }
                            Rectangle {
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.bottom: parent.bottom
                                height: 1
                                color: theme.colors.selection || theme.foreground
                            }

                            RowLayout {
                                id: sessionCells
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: root.colGap

                                RowLayout {
                                    Layout.preferredWidth: root.providerW
                                    Layout.minimumWidth: root.providerW
                                    Layout.maximumWidth: root.providerW
                                    spacing: 8
                                    ProviderMark {
                                        iconId: modelData.iconId || ""
                                        fallback: (backend.providerLabel(modelData.provider || "") || "?").charAt(0)
                                    }
                                    Label {
                                        objectName: "sessionProvider"
                                        Layout.fillWidth: true
                                        text: backend.providerLabel(modelData.provider || "")
                                        color: theme.foreground
                                        font.pixelSize: 14
                                        elide: Text.ElideRight
                                    }
                                }

                                Label {
                                    objectName: "sessionModel"
                                    Layout.preferredWidth: root.modelColumn
                                    Layout.minimumWidth: root.modelColumn
                                    Layout.maximumWidth: root.modelColumn
                                    text: modelData.model || ""
                                    color: theme.foreground
                                    font.pixelSize: 14
                                    elide: Text.ElideRight
                                }

                                Label {
                                    objectName: "sessionStatus"
                                    Layout.preferredWidth: root.statusW
                                    Layout.minimumWidth: root.statusW
                                    Layout.maximumWidth: root.statusW
                                    text: backend.sessionStatusLabel(modelData.status || "")
                                    color: root.statusColor(modelData.status || "")
                                    font.pixelSize: 14
                                    font.bold: modelData.status === "failed" || modelData.status === "stuck"
                                    elide: Text.ElideRight
                                }

                                Label {
                                    objectName: "sessionStarted"
                                    Layout.preferredWidth: root.startedW
                                    Layout.minimumWidth: root.startedW
                                    Layout.maximumWidth: root.startedW
                                    text: root.formatStart(modelData.startMs)
                                    color: theme.foreground
                                    font.pixelSize: 14
                                    elide: Text.ElideRight
                                }

                                Label {
                                    objectName: "sessionDuration"
                                    Layout.preferredWidth: root.durationW
                                    Layout.minimumWidth: root.durationW
                                    Layout.maximumWidth: root.durationW
                                    text: root.formatDuration(modelData.durationMs)
                                    color: theme.foreground
                                    font.pixelSize: 14
                                    horizontalAlignment: Text.AlignRight
                                }

                                Label {
                                    objectName: "sessionTokens"
                                    Layout.preferredWidth: root.tokensW
                                    Layout.minimumWidth: root.tokensW
                                    Layout.maximumWidth: root.tokensW
                                    text: root.formatTokens(modelData.tokens ? modelData.tokens.processed : 0)
                                    color: theme.foreground
                                    font.pixelSize: 14
                                    horizontalAlignment: Text.AlignRight
                                }

                                ColumnLayout {
                                    Layout.preferredWidth: root.costW
                                    Layout.minimumWidth: root.costW
                                    Layout.maximumWidth: root.costW
                                    spacing: 0
                                    Label {
                                        objectName: "sessionCost"
                                        Layout.fillWidth: true
                                        text: root.costLabel(modelData)
                                        color: theme.foreground
                                        font.pixelSize: 14
                                        horizontalAlignment: Text.AlignRight
                                        elide: Text.ElideRight
                                    }
                                    Label {
                                        Layout.fillWidth: true
                                        visible: root.unpricedHint(modelData) !== ""
                                        text: root.unpricedHint(modelData)
                                        color: theme.secondary
                                        font.pixelSize: 11
                                        horizontalAlignment: Text.AlignRight
                                        elide: Text.ElideRight
                                    }
                                }

                                Label {
                                    objectName: "sessionErrors"
                                    Layout.preferredWidth: root.errorsW
                                    Layout.minimumWidth: root.errorsW
                                    Layout.maximumWidth: root.errorsW
                                    text: String(Number(modelData.errorCount || 0))
                                    color: Number(modelData.errorCount || 0) > 0
                                           ? root.readable(theme.colors.red || theme.foreground)
                                           : theme.foreground
                                    font.pixelSize: 14
                                    horizontalAlignment: Text.AlignRight
                                    font.bold: Number(modelData.errorCount || 0) > 0
                                }
                            }

                            MouseArea {
                                id: sessionHover
                                objectName: "sessionRow"
                                anchors.fill: parent
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                onClicked: backend.openSession(modelData.id || "")
                            }
                        }
                    }
                }
            }

            // --- Session timeline ---
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 16
                visible: root.showingTimeline

                Button {
                    objectName: "sessionBackButton"
                    text: qsTr("Back to sessions")
                    Material.roundedScale: theme.radius
                    onClicked: backend.closeSession()
                }

                Label {
                    objectName: "sessionDetailError"
                    Layout.fillWidth: true
                    visible: root.sessionDetailError !== ""
                    text: root.sessionDetailError
                    color: theme.colors.red || theme.foreground
                    wrapMode: Text.Wrap
                }

                Label {
                    objectName: "sessionDetailDetail"
                    Layout.fillWidth: true
                    visible: root.sessionDetailDetail !== ""
                    text: root.sessionDetailDetail
                    color: theme.secondary
                    wrapMode: Text.Wrap
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 12
                    visible: root.sessionDetailError === "" && !!root.sessionDetail.id

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 12

                        ProviderMark {
                            iconId: root.sessionDetail.iconId || ""
                            fallback: (backend.providerLabel(root.sessionDetail.provider || "") || "?").charAt(0)
                        }

                        Label {
                            objectName: "timelineHeadline"
                            Layout.fillWidth: true
                            text: backend.providerLabel(root.sessionDetail.provider || "")
                                  + "  ·  " + (root.sessionDetail.model || "")
                            font.pixelSize: 22
                            elide: Text.ElideRight
                        }

                        Label {
                            objectName: "timelineStatus"
                            text: backend.sessionStatusLabel(root.sessionDetail.status || "")
                            color: root.statusColor(root.sessionDetail.status || "")
                            font.bold: root.sessionDetail.status === "failed" || root.sessionDetail.status === "stuck"
                        }
                    }

                    GridLayout {
                        Layout.fillWidth: true
                        columns: 2
                        columnSpacing: 24
                        rowSpacing: 6

                        Label { text: qsTr("Started"); color: theme.secondary }
                        Label {
                            text: root.formatStart(root.sessionDetail.startMs)
                            horizontalAlignment: Text.AlignRight
                            Layout.fillWidth: true
                        }
                        Label { text: qsTr("Duration"); color: theme.secondary }
                        Label {
                            text: root.formatDuration(root.sessionDetail.durationMs)
                            horizontalAlignment: Text.AlignRight
                            Layout.fillWidth: true
                        }
                        Label { text: qsTr("Tokens"); color: theme.secondary }
                        Label {
                            text: root.formatTokens(root.sessionDetail.tokens ? root.sessionDetail.tokens.processed : 0)
                            horizontalAlignment: Text.AlignRight
                            Layout.fillWidth: true
                        }
                        Label { text: qsTr("Cost"); color: theme.secondary }
                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 0
                            Label {
                                Layout.fillWidth: true
                                text: root.costLabel(root.sessionDetail)
                                horizontalAlignment: Text.AlignRight
                            }
                            Label {
                                Layout.fillWidth: true
                                visible: root.unpricedHint(root.sessionDetail) !== ""
                                text: root.unpricedHint(root.sessionDetail)
                                color: theme.secondary
                                font.pixelSize: 11
                                horizontalAlignment: Text.AlignRight
                            }
                        }
                        Label { text: qsTr("Errors"); color: theme.secondary }
                        Label {
                            text: String(Number(root.sessionDetail.errorCount || 0))
                            color: Number(root.sessionDetail.errorCount || 0) > 0
                                   ? (theme.colors.red || theme.foreground)
                                   : theme.foreground
                            horizontalAlignment: Text.AlignRight
                            Layout.fillWidth: true
                            font.bold: Number(root.sessionDetail.errorCount || 0) > 0
                        }
                        Label { text: qsTr("Calls"); color: theme.secondary }
                        Label {
                            text: String(Number(root.sessionDetail.callCount || root.timelineCalls.length || 0))
                            horizontalAlignment: Text.AlignRight
                            Layout.fillWidth: true
                        }
                    }

                    Label {
                        objectName: "timelineEmpty"
                        Layout.fillWidth: true
                        visible: root.timelineCalls.length === 0
                        text: qsTr("No calls in this session.")
                        color: theme.secondary
                        wrapMode: Text.Wrap
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        spacing: 10
                        visible: root.timelineCalls.length > 0

                        Label {
                            text: qsTr("Timeline")
                            color: theme.secondary
                        }

                        Repeater {
                            model: root.timelineCalls
                            delegate: ColumnLayout {
                                required property var modelData
                                required property int index
                                Layout.fillWidth: true
                                spacing: 4

                                RowLayout {
                                    Layout.fillWidth: true
                                    spacing: 12

                                    Label {
                                        objectName: "timelineOffset"
                                        Layout.preferredWidth: 88
                                        text: root.formatOffset(modelData.startOffsetMs)
                                        color: theme.secondary
                                    }

                                    Label {
                                        Layout.fillWidth: true
                                        text: modelData.model || ""
                                        elide: Text.ElideRight
                                    }

                                    Label {
                                        Layout.preferredWidth: 72
                                        text: root.formatDuration(modelData.durationMs)
                                        horizontalAlignment: Text.AlignRight
                                    }

                                    Label {
                                        Layout.preferredWidth: 88
                                        text: root.formatTokens(modelData.tokens ? modelData.tokens.processed : 0)
                                        horizontalAlignment: Text.AlignRight
                                    }

                                    Label {
                                        Layout.preferredWidth: 72
                                        text: root.costLabel(modelData)
                                        horizontalAlignment: Text.AlignRight
                                        elide: Text.ElideRight
                                    }

                                    Label {
                                        Layout.preferredWidth: 56
                                        text: modelData.ok === false ? qsTr("Error") : qsTr("OK")
                                        color: modelData.ok === false
                                               ? (theme.colors.red || theme.foreground)
                                               : (theme.secondary)
                                        horizontalAlignment: Text.AlignRight
                                        font.bold: modelData.ok === false
                                    }
                                }

                                Item {
                                    Layout.fillWidth: true
                                    height: 10

                                    Rectangle {
                                        anchors.fill: parent
                                        color: theme.colors.selection || theme.secondary
                                        opacity: 0.2
                                        radius: 2
                                    }

                                    Rectangle {
                                        objectName: "timelineBar"
                                        x: root.barX(modelData, parent.width)
                                        width: Math.min(root.barWidth(modelData, parent.width),
                                                        Math.max(0, parent.width - x))
                                        height: parent.height
                                        radius: 2
                                        color: modelData.ok === false
                                               ? (theme.colors.red || theme.accent)
                                               : theme.accent
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
