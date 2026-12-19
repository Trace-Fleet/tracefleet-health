import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Draws one fleet map (the JSON from `tracefleet-health fleet --json` or the
// `fleet` field of a replay). It only lays out what the engine already
// decided, so the board, the terminal and this view agree on every state.
ScrollView {
    id: root

    property var map: null
    property string errorText: ""
    property bool failed: errorText !== ""
    property string detailText: ""
    readonly property bool loaded: map !== null && map !== undefined && Object.keys(map).length > 0
    readonly property var providers: loaded && map.providers ? map.providers : []
    readonly property var sessions: loaded && map.sessions && map.sessions.active ? map.sessions.active : []
    readonly property var activity: loaded && map.activity ? map.activity : []
    readonly property bool rightToLeft: Qt.application.layoutDirection === Qt.RightToLeft

    function orDash(value) {
        return value === null || value === undefined || value === "" ? "\u2013" : "" + value
    }

    function metricSeverity(metrics, key) {
        return metrics && metrics.severity && metrics.severity[key] ? metrics.severity[key] : ""
    }

    function stamp(ms) {
        if (ms === null || ms === undefined || !Number.isFinite(Number(ms)))
            return qsTr("unknown")
        return Qt.formatDateTime(new Date(Number(ms)), Qt.DefaultLocaleShortDate)
    }

    function callsText(count) {
        return Number(count) === 1 ? qsTr("1 call") : qsTr("%1 calls").arg(Number(count || 0))
    }

    function seconds(ms) {
        if (ms === null || ms === undefined || !Number.isFinite(Number(ms)))
            return "\u2013"
        return qsTr("%1 s").arg((Number(ms) / 1000).toFixed(1))
    }

    function sessionInk(status) {
        if (status === "failed")
            return theme.statusInk("failing")
        if (status === "stuck")
            return theme.statusInk("slower")
        if (status === "running")
            return theme.statusInk("normal")
        return theme.secondary
    }

    clip: true
    contentWidth: availableWidth
    // The vertical scroll bar draws over the content, so keep the content clear of it while it scrolls.
    readonly property real scrollBarGutter: contentHeight > availableHeight ? effectiveScrollBarWidth : 0
    leftPadding: rightToLeft ? scrollBarGutter : 0
    rightPadding: rightToLeft ? 0 : scrollBarGutter

    ColumnLayout {
        id: column
        width: root.availableWidth
        spacing: 14

        Label {
            objectName: "fleetSummary"
            Layout.fillWidth: true
            visible: text !== ""
            text: root.loaded ? root.map.summary : ""
            font.pixelSize: 22
            wrapMode: Text.Wrap
            color: theme.foreground
        }

        Label {
            objectName: "fleetError"
            Layout.fillWidth: true
            visible: root.errorText !== ""
            text: root.errorText
            color: theme.ink("red")
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "fleetDetail"
            Layout.fillWidth: true
            visible: root.detailText !== ""
            text: root.detailText
            color: theme.boardNote
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "fleetEmpty"
            Layout.fillWidth: true
            visible: !root.loaded && !root.failed
            text: qsTr("No recorded calls yet.")
            color: theme.foreground
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "fleetNoProviders"
            Layout.fillWidth: true
            visible: root.loaded && root.providers.length === 0
            text: qsTr("No provider is reporting.")
            color: theme.foreground
            wrapMode: Text.Wrap
        }

        Repeater {
            model: root.providers

            delegate: Rectangle {
                id: card
                required property var modelData
                readonly property var metrics: modelData.metrics || ({})

                objectName: "fleetProvider"
                Layout.fillWidth: true
                implicitHeight: body.implicitHeight + 24
                color: theme.background
                border.color: theme.colors.selection
                border.width: 1
                radius: theme.radius
                clip: true

                Rectangle {
                    objectName: "fleetRail"
                    property string providerId: card.modelData.id || ""
                    width: 3
                    x: root.rightToLeft ? parent.width - width : 0
                    anchors.top: parent.top
                    anchors.bottom: parent.bottom
                    color: theme.vendorMark(providerId)
                }

                ColumnLayout {
                    id: body
                    y: 12
                    x: root.rightToLeft ? 12 : 15
                    width: card.width - 27
                    spacing: 6

                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 10

                        Label {
                            objectName: "fleetProviderName"
                            Layout.fillWidth: true
                            text: card.modelData.name || ""
                            font.pixelSize: 16
                            font.bold: true
                            elide: Text.ElideRight
                            color: theme.foreground
                        }

                        Label {
                            objectName: "fleetPill"
                            text: card.modelData.pill || ""
                            font.bold: true
                            color: theme.statusInk(card.modelData.state || "")
                        }
                    }

                    Label {
                        objectName: "fleetSentence"
                        Layout.fillWidth: true
                        visible: text !== ""
                        text: card.modelData.sentence || ""
                        wrapMode: Text.Wrap
                        color: theme.foreground
                    }

                    Label {
                        objectName: "fleetStatus"
                        Layout.fillWidth: true
                        visible: text !== ""
                        text: card.modelData.status || ""
                        wrapMode: Text.Wrap
                        color: theme.boardNote
                    }

                    GridLayout {
                        id: metricGrid
                        // Equal columns from the card width, which every card shares, so the metrics line up across cards.
                        readonly property real cellWidth: Math.floor((body.width - columnSpacing * (columns - 1)) / columns)
                        Layout.fillWidth: true
                        columns: body.width >= 560 ? 6 : 3
                        columnSpacing: 12
                        rowSpacing: 4

                        Repeater {
                            model: [
                                { label: qsTr("Calls"), value: root.orDash(card.metrics.calls), severity: "" },
                                { label: qsTr("Error rate"), value: root.orDash(card.metrics.errorRate), severity: root.metricSeverity(card.metrics, "errorRate") },
                                { label: qsTr("Typical reply"), value: root.orDash(card.metrics.median), severity: "" },
                                { label: qsTr("Slow replies"), value: root.orDash(card.metrics.slow), severity: root.metricSeverity(card.metrics, "slow") },
                                { label: qsTr("Sessions"), value: root.orDash(card.modelData.activeSessions), severity: "" },
                                { label: qsTr("Last seen"), value: root.orDash(card.metrics.lastSeen), severity: "" }
                            ]

                            delegate: ColumnLayout {
                                required property var modelData
                                objectName: "fleetMetric"
                                Layout.preferredWidth: metricGrid.cellWidth
                                Layout.maximumWidth: metricGrid.cellWidth
                                spacing: 0

                                Label {
                                    objectName: "fleetMetricLabel"
                                    Layout.fillWidth: true
                                    elide: Text.ElideRight
                                    text: modelData.label
                                    color: theme.boardNote
                                    font.pixelSize: 12
                                    font.bold: !!modelData.severity
                                }
                                Label {
                                    objectName: "fleetMetricValue"
                                    Layout.fillWidth: true
                                    text: modelData.value
                                    color: theme.colors ? theme.severityInk(modelData.severity) : theme.foreground
                                    font.pixelSize: 15
                                    font.bold: !!modelData.severity
                                    elide: Text.ElideRight
                                }
                            }
                        }
                    }
                }
            }
        }

        Label {
            objectName: "fleetSessionsHeading"
            Layout.fillWidth: true
            visible: root.loaded
            text: qsTr("Active sessions")
            font.bold: true
            color: theme.foreground
        }

        Repeater {
            model: root.sessions

            delegate: RowLayout {
                id: sessionRow
                required property var modelData
                objectName: "fleetSession"
                Layout.fillWidth: true
                spacing: 12

                Label {
                    objectName: "fleetSessionStatus"
                    Layout.preferredWidth: 88
                    text: backend.sessionStatusLabel(sessionRow.modelData.status || "")
                    font.bold: true
                    color: root.sessionInk(sessionRow.modelData.status || "")
                }
                Label {
                    objectName: "fleetSessionName"
                    Layout.fillWidth: true
                    text: (sessionRow.modelData.providerName || "") + "  ·  " + (sessionRow.modelData.model || "")
                    elide: Text.ElideRight
                    color: theme.foreground
                }
                Label {
                    objectName: "fleetSessionStarted"
                    text: root.stamp(sessionRow.modelData.startMs)
                    color: theme.secondary
                }
                Label {
                    objectName: "fleetSessionCalls"
                    text: root.callsText(sessionRow.modelData.callCount)
                    color: theme.secondary
                }
            }
        }

        Label {
            objectName: "fleetSessionsEmpty"
            Layout.fillWidth: true
            visible: root.loaded && root.sessions.length === 0
            text: qsTr("No running or stuck sessions.")
            color: theme.secondary
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "fleetActivityHeading"
            Layout.fillWidth: true
            visible: root.loaded
            text: qsTr("Recent activity")
            font.bold: true
            color: theme.foreground
        }

        Repeater {
            model: root.activity

            delegate: RowLayout {
                id: activityRow
                required property var modelData
                objectName: "fleetActivity"
                Layout.fillWidth: true
                spacing: 12

                Label {
                    objectName: "fleetActivityTime"
                    Layout.preferredWidth: 140
                    text: root.stamp(activityRow.modelData.atMs)
                    color: theme.secondary
                }
                Label {
                    objectName: "fleetActivityName"
                    Layout.fillWidth: true
                    text: (activityRow.modelData.providerName || "") + "  ·  " + (activityRow.modelData.model || "")
                    elide: Text.ElideRight
                    color: theme.foreground
                }
                Label {
                    objectName: "fleetActivityOutcome"
                    text: activityRow.modelData.ok ? qsTr("OK") : qsTr("Failed")
                    font.bold: true
                    color: activityRow.modelData.ok ? theme.statusInk("normal") : theme.statusInk("failing")
                }
                Label {
                    objectName: "fleetActivityDuration"
                    text: root.seconds(activityRow.modelData.durationMs)
                    color: theme.secondary
                }
                Label {
                    objectName: "fleetActivityCanary"
                    visible: activityRow.modelData.canary === true
                    text: qsTr("canary")
                    color: theme.secondary
                }
            }
        }

        Label {
            objectName: "fleetActivityEmpty"
            Layout.fillWidth: true
            visible: root.loaded && root.activity.length === 0
            text: qsTr("No calls yet.")
            color: theme.secondary
            wrapMode: Text.Wrap
        }
    }
}
