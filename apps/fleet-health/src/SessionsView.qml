import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

Item {
    id: root
    property var sessionsPayload: ({})
    property string sessionsError: ""
    property string sessionsDetail: ""
    property bool lightSurface: false

    readonly property var rows: sessionsPayload.sessions || []
    readonly property int sessionCount: Number(sessionsPayload.sessionCount || 0)

    function formatTokens(n) {
        return Number(n || 0).toLocaleString(Qt.locale(), "f", 0)
    }

    function formatUsd(n) {
        return "$" + Number(n || 0).toLocaleString(Qt.locale(), "f", 2)
    }

    function formatDuration(ms) {
        var total = Math.max(0, Math.floor(Number(ms || 0) / 1000))
        var hours = Math.floor(total / 3600)
        var minutes = Math.floor((total % 3600) / 60)
        var seconds = total % 60
        if (hours > 0)
            return hours + "h " + minutes + "m"
        if (minutes > 0)
            return minutes + "m " + seconds + "s"
        return seconds + "s"
    }

    function formatStart(ms) {
        if (!ms)
            return qsTr("unknown")
        return Qt.formatDateTime(new Date(Number(ms)), Qt.DefaultLocaleShortDate)
    }

    function costLabel(row) {
        if (!row.cost || row.cost.kind === "unpriced")
            return qsTr("unpriced")
        return formatUsd(row.cost.usd)
    }

    function unpricedHint(row) {
        var unpriced = Number(row.unpricedTokens || 0)
        if (!row.cost || row.cost.kind === "unpriced" || unpriced <= 0)
            return ""
        return formatTokens(unpriced) + " " + qsTr("unpriced")
    }

    function statusColor(status) {
        if (status === "failed")
            return theme.colors.red || theme.accent
        if (status === "stuck")
            return theme.colors.yellow || theme.accent
        if (status === "running")
            return theme.colors.green || theme.accent
        return theme.colors.muted || theme.foreground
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

    ScrollView {
        id: scroll
        anchors.fill: parent
        clip: true
        contentWidth: availableWidth

        ColumnLayout {
            width: scroll.availableWidth
            spacing: 16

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
                color: theme.colors.muted || theme.foreground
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
                color: theme.colors.muted || theme.foreground
                wrapMode: Text.Wrap
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 8
                visible: root.rows.length > 0

                Repeater {
                    model: root.rows
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 12

                        ProviderMark {
                            iconId: modelData.iconId || ""
                            fallback: (backend.providerLabel(modelData.provider || "") || "?").charAt(0)
                        }

                        Label {
                            Layout.preferredWidth: 72
                            text: backend.providerLabel(modelData.provider || "")
                            elide: Text.ElideRight
                        }

                        Label {
                            Layout.fillWidth: true
                            text: modelData.model || ""
                            elide: Text.ElideRight
                        }

                        Label {
                            objectName: "sessionStatus"
                            Layout.preferredWidth: 80
                            text: backend.sessionStatusLabel(modelData.status || "")
                            color: root.statusColor(modelData.status || "")
                            font.bold: modelData.status === "failed" || modelData.status === "stuck"
                        }

                        Label {
                            Layout.preferredWidth: 120
                            text: root.formatStart(modelData.startMs)
                            color: theme.colors.muted || theme.foreground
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

                        ColumnLayout {
                            Layout.preferredWidth: 96
                            spacing: 0
                            Label {
                                Layout.fillWidth: true
                                text: root.costLabel(modelData)
                                horizontalAlignment: Text.AlignRight
                                elide: Text.ElideRight
                            }
                            Label {
                                Layout.fillWidth: true
                                visible: root.unpricedHint(modelData) !== ""
                                text: root.unpricedHint(modelData)
                                color: theme.colors.muted || theme.foreground
                                font.pixelSize: 11
                                horizontalAlignment: Text.AlignRight
                                elide: Text.ElideRight
                            }
                        }

                        Label {
                            Layout.preferredWidth: 36
                            text: String(Number(modelData.errorCount || 0))
                            color: Number(modelData.errorCount || 0) > 0
                                   ? (theme.colors.red || theme.foreground)
                                   : (theme.colors.muted || theme.foreground)
                            horizontalAlignment: Text.AlignRight
                            font.bold: Number(modelData.errorCount || 0) > 0
                        }
                    }
                }
            }
        }
    }
}
