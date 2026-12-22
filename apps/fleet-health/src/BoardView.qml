import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "ProviderState.js" as ProviderState

Item {
    id: board

    property string confirmingProviderId: ""
    readonly property bool rightToLeft: Qt.application.layoutDirection === Qt.RightToLeft

    function metricValue(metrics, key) {
        if (!metrics || metrics[key] === undefined || metrics[key] === null)
            return ""
        return "" + metrics[key]
    }

    function metricSeverity(metrics, key) {
        if (!metrics || !metrics.severity || metrics.severity[key] === undefined)
            return ""
        return metrics.severity[key]
    }

    TaskComposer { id: taskComposer }
    HandoffDialog { id: handoffDialog }

    component ProviderMark: Item {
        id: mark
        property string iconId: ""
        property string fallback: "?"
        implicitWidth: 22
        implicitHeight: 22
        property var candidates: backend.iconCandidates(iconId, theme.light)
        property int candidateIndex: 0
        onIconIdChanged: candidateIndex = 0
        onCandidatesChanged: candidateIndex = 0

        Image {
            id: markImage
            anchors.fill: parent
            source: mark.candidateIndex < mark.candidates.length ? mark.candidates[mark.candidateIndex] : ""
            fillMode: Image.PreserveAspectFit
            sourceSize.width: 44
            sourceSize.height: 44
            onStatusChanged: if (status === Image.Error && mark.candidateIndex < mark.candidates.length)
                Qt.callLater(function() { mark.candidateIndex++ })
        }

        Label {
            objectName: "providerInitial"
            anchors.centerIn: parent
            visible: markImage.status !== Image.Ready
            text: mark.fallback
            font.pixelSize: Math.round(13 * preferences.textScale / 100)
            font.bold: true
            color: theme.foreground
        }
    }

    component Metric: ColumnLayout {
        id: metric
        property string label
        property string value
        property string valueName
        property string severity: ""
        visible: value !== ""
        spacing: 0
        Layout.fillWidth: true

        Label {
            objectName: "metricLabel"
            text: metric.label
            color: theme.boardNote
            font.pixelSize: Math.round(12 * preferences.textScale / 100)
            font.bold: metric.severity !== ""
        }
        Label {
            objectName: metric.valueName
            text: metric.value
            color: theme.colors ? theme.severityInk(metric.severity) : theme.foreground
            font.pixelSize: Math.round(15 * preferences.textScale / 100)
            font.bold: metric.severity !== ""
            elide: Text.ElideRight
            Layout.fillWidth: true
        }
    }

    ColumnLayout {
        anchors.fill: parent
        spacing: 12

        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            Label {
                objectName: "summary"
                Layout.fillWidth: true
                text: backend.summary
                font.pixelSize: Math.round(22 * preferences.textScale / 100)
                wrapMode: Text.Wrap
                color: theme.foreground
                visible: text !== ""
            }

            ButtonGroup { id: windowGroup; exclusive: true }

            PaletteButton {
                id: window15m
                objectName: "window15m"
                text: "15m"
                checkable: true
                ButtonGroup.group: windowGroup
                onClicked: backend.boardWindow = "15m"
                Binding {
                    target: window15m
                    property: "checked"
                    value: backend.boardWindow === "15m"
                }
            }
            PaletteButton {
                id: window1h
                objectName: "window1h"
                text: "1h"
                checkable: true
                ButtonGroup.group: windowGroup
                onClicked: backend.boardWindow = "1h"
                Binding {
                    target: window1h
                    property: "checked"
                    value: backend.boardWindow === "1h"
                }
            }
            PaletteButton {
                id: window1d
                objectName: "window1d"
                text: "1d"
                checkable: true
                ButtonGroup.group: windowGroup
                onClicked: backend.boardWindow = "1d"
                Binding {
                    target: window1d
                    property: "checked"
                    value: backend.boardWindow === "1d"
                }
            }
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
                color: theme.foreground
            }

            PaletteButton {
                objectName: "clearPreference"
                text: qsTr("Clear")
                onClicked: backend.clearPreference()
            }
        }

        Label {
            objectName: "preferenceError"
            Layout.fillWidth: true
            visible: backend.preferenceError !== ""
            text: backend.preferenceError
            color: theme.colors ? theme.ink("red") : theme.foreground
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "empty"
            Layout.fillWidth: true
            visible: backend.providers.length === 0 && backend.error === ""
            text: qsTr("No provider is reporting.")
            color: theme.foreground
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "error"
            Layout.fillWidth: true
            visible: backend.error !== ""
            text: backend.error
            color: theme.colors ? theme.ink("red") : theme.foreground
            wrapMode: Text.Wrap
        }

        Label {
            objectName: "detail"
            Layout.fillWidth: true
            visible: backend.detail !== ""
            text: backend.detail
            wrapMode: Text.Wrap
            color: theme.boardNote
        }

        PageScrollView {
            id: boardScroll
            objectName: "boardScroll"
            Layout.fillWidth: true
            Layout.fillHeight: true
            contentWidth: availableWidth
            visible: backend.providers.length > 0

            GridLayout {
                id: providerGrid
                objectName: "providerGrid"
                width: boardScroll.availableWidth
                height: Math.max(implicitHeight, boardScroll.availableHeight)
                columns: width >= 720 ? 2 : 1
                columnSpacing: 12
                rowSpacing: 12

                Repeater {
                    model: backend.providers

                    delegate: Rectangle {
                        id: card
                        required property var modelData
                        readonly property bool confirming: board.confirmingProviderId !== "" && board.confirmingProviderId === (modelData.id || "")
                        readonly property bool metricsPresent: modelData.metrics && modelData.metrics.present === true
                        readonly property string badgeState: modelData.state || ""
                        readonly property color badgeColor: theme.colors ? theme.statusInk(badgeState) : theme.foreground
                        readonly property string providerId: modelData.id || ""
                        readonly property bool selected: providerId !== "" && backend.preference.provider === providerId
                        readonly property bool recommended: modelData.recommend !== undefined && modelData.recommend.id !== undefined
                        readonly property var switchTarget: recommended ? modelData.recommend
                                                            : modelData.switchTo && modelData.switchTo.length > 0 ? modelData.switchTo[0] : null
                        readonly property string subtitle: [modelData.maker || "", modelData.model || ""].filter(function(part) { return part !== "" }).join("  ·  ")

                        objectName: "providerCard"
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        implicitHeight: cardBody.implicitHeight + 24
                        color: theme.background
                        border.color: selected || preferences.strongBorders ? theme.foreground : theme.colors.selection
                        border.width: preferences.strongBorders ? (selected ? 3 : 2) : (selected ? 2 : 1)
                        radius: theme.radius
                        clip: true

                        Rectangle {
                            objectName: "providerRail"
                            width: 3
                            x: board.rightToLeft ? parent.width - width : 0
                            anchors.top: parent.top
                            anchors.bottom: parent.bottom
                            property string providerId: modelData.id || ""
                            color: theme.colors ? theme.vendorMark(providerId) : theme.foreground
                        }

                        ColumnLayout {
                            id: cardBody
                            y: 12
                            x: board.rightToLeft ? 12 : 15
                            width: card.width - 27
                            spacing: 8

                            RowLayout {
                                Layout.fillWidth: true
                                spacing: 8
                                LayoutMirroring.enabled: board.rightToLeft

                                ProviderMark {
                                    objectName: "providerMark"
                                    iconId: modelData.iconId || ""
                                    fallback: (modelData.name || "?").charAt(0)
                                }

                                ColumnLayout {
                                    Layout.fillWidth: true
                                    spacing: 0

                                    Label {
                                        objectName: "providerName"
                                        Layout.fillWidth: true
                                        text: modelData.name || ""
                                        elide: Text.ElideRight
                                        font.pixelSize: Math.round(18 * preferences.textScale / 100)
                                        font.bold: true
                                        color: theme.foreground
                                    }
                                    Label {
                                        objectName: "providerSubtitle"
                                        Layout.fillWidth: true
                                        visible: card.subtitle !== ""
                                        text: card.subtitle
                                        elide: Text.ElideRight
                                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                        color: theme.boardNote
                                    }
                                    Label {
                                        objectName: "providerRole"
                                        Layout.fillWidth: true
                                        visible: (modelData.role || "") !== ""
                                        text: qsTr("Best for %1").arg(ProviderState.role(modelData.role || ""))
                                        elide: Text.ElideRight
                                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                        color: theme.foreground
                                    }
                                }

                                Rectangle {
                                    objectName: "providerBadge"
                                    visible: (modelData.pill || "") !== ""
                                    implicitWidth: pillRow.implicitWidth + 16
                                    implicitHeight: pillRow.implicitHeight + 8
                                    radius: theme.radius
                                    color: theme.background
                                    border.width: preferences.strongBorders ? 2 : 1
                                    border.color: card.badgeColor

                                    Row {
                                        id: pillRow
                                        anchors.centerIn: parent
                                        spacing: 5
                                        Label {
                                            objectName: "providerGlyph"
                                            anchors.verticalCenter: parent.verticalCenter
                                            text: ProviderState.glyph(card.badgeState)
                                            color: card.badgeColor
                                            font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                            Accessible.ignored: true
                                        }
                                        Label {
                                            id: pillLabel
                                            objectName: "providerPill"
                                            anchors.verticalCenter: parent.verticalCenter
                                            text: ProviderState.pill(card.badgeState, modelData.pill || "")
                                            color: card.badgeColor
                                            font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                            font.bold: true
                                        }
                                    }
                                }
                            }

                            Label {
                                objectName: "providerSentence"
                                Layout.fillWidth: true
                                visible: text !== ""
                                text: modelData.sentence || ""
                                wrapMode: Text.Wrap
                                color: theme.foreground
                            }

                            Label {
                                objectName: "providerHeadroom"
                                readonly property bool low: modelData.headroom !== undefined && modelData.headroom.level === "low"
                                Layout.fillWidth: true
                                visible: text !== ""
                                text: ProviderState.headroom(modelData.headroom)
                                wrapMode: Text.Wrap
                                font.pixelSize: Math.round(13 * preferences.textScale / 100)
                                font.bold: low
                                color: low && theme.colors ? theme.severityInk("warning") : theme.foreground
                            }

                            Label {
                                objectName: "providerLearning"
                                Layout.fillWidth: true
                                visible: (modelData.learningText || "") !== ""
                                text: modelData.learningText || ""
                                wrapMode: Text.Wrap
                                color: theme.foreground
                            }

                            Label {
                                objectName: "providerStatus"
                                Layout.fillWidth: true
                                visible: (modelData.status || "") !== ""
                                text: modelData.status || ""
                                wrapMode: Text.Wrap
                                color: theme.foreground
                            }

                            Label {
                                objectName: "providerHint"
                                Layout.fillWidth: true
                                visible: (modelData.hint || "") !== "" && !card.recommended
                                text: modelData.hint || ""
                                wrapMode: Text.Wrap
                                color: theme.boardNote
                            }

                            Label {
                                objectName: "providerRecommend"
                                Layout.fillWidth: true
                                visible: card.recommended
                                text: card.recommended
                                      ? qsTr("Recommended: switch to %1 (%2)").arg(modelData.recommend.name).arg(ProviderState.headroom(modelData.recommend.headroom))
                                      : ""
                                wrapMode: Text.Wrap
                                font.bold: true
                                color: theme.boardNote
                            }

                            GridLayout {
                                Layout.fillWidth: true
                                columns: 2
                                columnSpacing: 16
                                rowSpacing: 6
                                visible: card.metricsPresent

                                Metric {
                                    label: qsTr("Calls")
                                    value: card.metricsPresent ? ("" + modelData.metrics.calls) : ""
                                    valueName: "providerCalls"
                                }
                                Metric {
                                    label: qsTr("Error rate")
                                    value: board.metricValue(modelData.metrics, "errorRate")
                                    severity: board.metricSeverity(modelData.metrics, "errorRate")
                                    valueName: "providerErrorRate"
                                }
                                Metric {
                                    label: qsTr("Typical reply")
                                    value: board.metricValue(modelData.metrics, "median")
                                    valueName: "providerMedian"
                                }
                                Metric {
                                    label: qsTr("Slow replies")
                                    value: board.metricValue(modelData.metrics, "slow")
                                    severity: board.metricSeverity(modelData.metrics, "slow")
                                    valueName: "providerSlow"
                                }
                                Metric {
                                    label: qsTr("Last seen")
                                    value: !card.metricsPresent ? ""
                                           : board.metricValue(modelData.metrics, "lastSeen") !== ""
                                             ? board.metricValue(modelData.metrics, "lastSeen")
                                             : qsTr("Not seen yet")
                                    valueName: "providerLastSeen"
                                }
                            }

                            Flow {
                                Layout.fillWidth: true
                                spacing: 8

                                PaletteButton {
                                    objectName: "useNext"
                                    property string providerId: card.providerId
                                    text: card.selected ? qsTr("✓ Next up") : qsTr("Use next")
                                    accented: card.selected
                                    enabled: card.selected || modelData.useNext === true
                                    Accessible.name: card.selected ? qsTr("%1 is next up").arg(modelData.name || "")
                                                                   : qsTr("Use %1 next").arg(modelData.name || "")
                                    onClicked: if (!card.selected)
                                        backend.switchProvider("", card.providerId, "Picked with Use next.")

                                    MouseArea {
                                        anchors.fill: parent
                                        acceptedButtons: Qt.NoButton
                                        cursorShape: Qt.PointingHandCursor
                                    }
                                }

                                PaletteButton {
                                    id: newTask
                                    objectName: "newTask"
                                    property string providerId: card.providerId
                                    visible: backend.canStartTask(card.providerId)
                                    enabled: backend.taskPhase !== "dispatching" || taskComposer.providerId === card.providerId
                                    text: qsTr("New T3 task")
                                    Accessible.name: qsTr("New T3 task on %1").arg(modelData.name || "")
                                    onClicked: taskComposer.openFor(newTask, card.providerId, modelData.name || "", modelData.role || "")
                                }

                                PaletteButton {
                                    id: passWork
                                    objectName: "passWork"
                                    property string providerId: card.providerId
                                    visible: backend.canStartTask(card.providerId)
                                    enabled: !handoffDialog.busy || handoffDialog.providerId === card.providerId
                                    text: qsTr("Hand off / review")
                                    Accessible.name: qsTr("Hand off work to %1, or ask it for a review").arg(modelData.name || "")
                                    onClicked: handoffDialog.openFor(passWork, card.providerId, modelData.name || "", modelData.role || "")
                                }

                                PaletteButton {
                                    objectName: "switchProvider"
                                    visible: card.switchTarget !== null && !card.confirming
                                    text: qsTr("Switch")
                                    onClicked: board.confirmingProviderId = modelData.id || ""
                                }
                            }

                            ColumnLayout {
                                objectName: "switchConfirm"
                                visible: card.confirming
                                Layout.fillWidth: true
                                spacing: 4

                                Label {
                                    objectName: "confirmSwitchLabel"
                                    Layout.fillWidth: true
                                    visible: card.switchTarget !== null
                                    text: qsTr("Confirm switch to %1").arg(card.switchTarget ? card.switchTarget.name : "")
                                    wrapMode: Text.Wrap
                                    color: theme.foreground
                                }
                                RowLayout {
                                    spacing: 8

                                    PaletteButton {
                                        objectName: "confirmSwitch"
                                        text: qsTr("Switch")
                                        enabled: card.switchTarget !== null
                                        onClicked: {
                                            if (card.switchTarget)
                                                backend.switchProvider(card.providerId, card.switchTarget.id, card.switchTarget.reason || modelData.hint || "")
                                            board.confirmingProviderId = ""
                                        }
                                    }
                                    PaletteButton {
                                        objectName: "cancelSwitch"
                                        text: qsTr("Cancel")
                                        onClicked: board.confirmingProviderId = ""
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
