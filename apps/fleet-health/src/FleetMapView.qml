import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "ProviderState.js" as ProviderState

// Draws one fleet map (the JSON from `tracefleet-health fleet --json` or the
// `fleet` field of a replay). It only lays out what the engine already
// decided, so the board, the terminal and this view agree on every state.
PageScrollView {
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
    readonly property string language: translator ? translator.language : ""
    // Row columns take the wider of a template value and the rows on screen, so every row lines up, a typical refresh
    // never moves them, and an outsized value widens the whole column instead of eliding.
    readonly property var tabular: ({ "tnum": 1 })
    readonly property int stampWidth: widestOf([stampProbe], [sessionStampProbes, activityStampProbes])
    readonly property int callsWidth: widestOf([callsProbe], [callsProbes])
    readonly property int outcomeWidth: widestOf([okProbe, failedProbe], [])
    readonly property int durationWidth: widestOf([durationProbe], [durationProbes])
    readonly property int canaryWidth: widestOf([canaryProbe], [])

    function widestOf(labels, repeaters) {
        var widest = 0
        for (var i = 0; i < labels.length; i++)
            widest = Math.max(widest, labels[i].implicitWidth)
        for (var r = 0; r < repeaters.length; r++)
            for (var j = 0; j < repeaters[r].count; j++)
                widest = Math.max(widest, repeaters[r].itemAt(j).implicitWidth)
        return Math.ceil(widest)
    }

    function orDash(value) {
        return value === null || value === undefined || value === "" ? "\u2013" : "" + value
    }

    function metricSeverity(metrics, key) {
        return metrics && metrics.severity && metrics.severity[key] ? metrics.severity[key] : ""
    }

    function stamp(ms) {
        if (ms === null || ms === undefined || !Number.isFinite(Number(ms)))
            return qsTr("unknown")
        // The default QLocale follows the language but notifies no binding, so reading the language re-runs callers.
        root.language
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

    contentWidth: availableWidth

    ColumnLayout {
        id: column
        width: root.availableWidth
        spacing: 14

        Item {
            visible: false
            Label { id: stampProbe; font.features: root.tabular; text: root.stamp(new Date(2099, 11, 17, 12, 59, 59).getTime()) }
            Label { id: callsProbe; font.features: root.tabular; text: root.callsText(8888) }
            Label { id: okProbe; font.bold: true; text: qsTr("OK") }
            Label { id: failedProbe; font.bold: true; text: qsTr("Failed") }
            Label { id: durationProbe; font.features: root.tabular; text: root.seconds(9999900) }
            Label { id: canaryProbe; text: qsTr("canary") }
            Repeater {
                id: sessionStampProbes
                model: root.sessions
                Label { required property var modelData; font.features: root.tabular; text: root.stamp(modelData.startMs) }
            }
            Repeater {
                id: activityStampProbes
                model: root.activity
                Label { required property var modelData; font.features: root.tabular; text: root.stamp(modelData.atMs) }
            }
            Repeater {
                id: callsProbes
                model: root.sessions
                Label { required property var modelData; font.features: root.tabular; text: root.callsText(modelData.callCount) }
            }
            Repeater {
                id: durationProbes
                model: root.activity
                Label { required property var modelData; font.features: root.tabular; text: root.seconds(modelData.durationMs) }
            }
        }

        Label {
            objectName: "fleetSummary"
            Layout.fillWidth: true
            visible: text !== ""
            text: root.loaded ? root.map.summary : ""
            font.pixelSize: Math.round(22 * preferences.textScale / 100)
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
                border.color: preferences.strongBorders ? theme.foreground : theme.colors.selection
                border.width: preferences.strongBorders ? 2 : 1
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
                            font.pixelSize: Math.round(16 * preferences.textScale / 100)
                            font.bold: true
                            elide: Text.ElideRight
                            color: theme.foreground
                        }
                        Label {
                            objectName: "fleetGlyph"
                            text: ProviderState.glyph(card.modelData.state || "")
                            color: theme.statusInk(card.modelData.state || "")
                            Accessible.ignored: true
                        }

                        Label {
                            objectName: "fleetPill"
                            text: ProviderState.pill(card.modelData.state || "", card.modelData.pill || "")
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
                                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                    font.bold: !!modelData.severity
                                }
                                Label {
                                    objectName: "fleetMetricValue"
                                    Layout.fillWidth: true
                                    text: modelData.value
                                    color: theme.colors ? theme.severityInk(modelData.severity) : theme.foreground
                                    font.pixelSize: Math.round(15 * preferences.textScale / 100)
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
                    objectName: "fleetSessionGlyph"
                    text: ProviderState.glyph(ProviderState.sessionState(sessionRow.modelData.status || ""))
                    color: root.sessionInk(sessionRow.modelData.status || "")
                    Accessible.ignored: true
                }
                Label {
                    objectName: "fleetSessionStatus"
                    Layout.preferredWidth: Math.round(88 * preferences.textScale / 100)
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
                    Layout.preferredWidth: root.stampWidth
                    horizontalAlignment: Text.AlignRight
                    font.features: root.tabular
                    elide: Text.ElideRight
                    text: root.stamp(sessionRow.modelData.startMs)
                    color: theme.secondary
                }
                Label {
                    objectName: "fleetSessionCalls"
                    Layout.preferredWidth: root.callsWidth
                    horizontalAlignment: Text.AlignRight
                    font.features: root.tabular
                    elide: Text.ElideRight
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
                    Layout.preferredWidth: root.stampWidth
                    font.features: root.tabular
                    elide: Text.ElideRight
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
                    objectName: "fleetActivityGlyph"
                    text: ProviderState.glyph(activityRow.modelData.ok ? "normal" : "failing")
                    color: activityRow.modelData.ok ? theme.statusInk("normal") : theme.statusInk("failing")
                    Accessible.ignored: true
                }
                Label {
                    objectName: "fleetActivityOutcome"
                    Layout.preferredWidth: root.outcomeWidth
                    text: activityRow.modelData.ok ? qsTr("OK") : qsTr("Failed")
                    font.bold: true
                    color: activityRow.modelData.ok ? theme.statusInk("normal") : theme.statusInk("failing")
                }
                Label {
                    objectName: "fleetActivityDuration"
                    Layout.preferredWidth: root.durationWidth
                    horizontalAlignment: Text.AlignRight
                    font.features: root.tabular
                    elide: Text.ElideRight
                    text: root.seconds(activityRow.modelData.durationMs)
                    color: theme.secondary
                }
                Item {
                    Layout.preferredWidth: root.canaryWidth
                    implicitHeight: canary.implicitHeight
                    Label {
                        id: canary
                        objectName: "fleetActivityCanary"
                        visible: activityRow.modelData.canary === true
                        text: qsTr("canary")
                        color: theme.secondary
                    }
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
