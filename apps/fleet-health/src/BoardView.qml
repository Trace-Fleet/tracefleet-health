import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

Item {
    id: board

    property string confirmingProviderId: ""
    readonly property bool rightToLeft: Qt.application.layoutDirection === Qt.RightToLeft

    readonly property var vendorColors: ({
        anthropic: "#D97706",
        xai: "#2563EB",
        openai: "#16A34A",
        google: "#DC2626"
    })

    function vendorColor(id) {
        return board.vendorColors[id] || theme.accent
    }

    function metricValue(metrics, key) {
        if (!metrics || metrics[key] === undefined || metrics[key] === null)
            return ""
        return "" + metrics[key]
    }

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
            anchors.centerIn: parent
            visible: markImage.status !== Image.Ready
            text: mark.fallback
            font.pixelSize: 13
            font.bold: true
            color: theme.foreground
        }
    }

    component Metric: ColumnLayout {
        id: metric
        property string label
        property string value
        property string valueName
        visible: value !== ""
        spacing: 0
        Layout.fillWidth: true

        Label {
            text: metric.label
            color: theme.boardNote
            font.pixelSize: 12
        }
        Label {
            objectName: metric.valueName
            text: metric.value
            color: theme.foreground
            font.pixelSize: 15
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
                font.pixelSize: 22
                wrapMode: Text.Wrap
                color: theme.foreground
                visible: text !== ""
            }

            ButtonGroup { id: windowGroup; exclusive: true }

            Button {
                id: window15m
                objectName: "window15m"
                text: "15m"
                checkable: true
                ButtonGroup.group: windowGroup
                onClicked: backend.boardWindow = "15m"
                Material.roundedScale: theme.radius
                Binding {
                    target: window15m
                    property: "checked"
                    value: backend.boardWindow === "15m"
                }
            }
            Button {
                id: window1h
                objectName: "window1h"
                text: "1h"
                checkable: true
                ButtonGroup.group: windowGroup
                onClicked: backend.boardWindow = "1h"
                Material.roundedScale: theme.radius
                Binding {
                    target: window1h
                    property: "checked"
                    value: backend.boardWindow === "1h"
                }
            }
            Button {
                id: window1d
                objectName: "window1d"
                text: "1d"
                checkable: true
                ButtonGroup.group: windowGroup
                onClicked: backend.boardWindow = "1d"
                Material.roundedScale: theme.radius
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
            color: theme.ink("red")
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
            color: theme.ink("red")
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

        ScrollView {
            id: boardScroll
            Layout.fillWidth: true
            Layout.fillHeight: true
            clip: true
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
                        readonly property color badgeColor: theme.statusInk(badgeState)
                        readonly property string subtitle: [modelData.maker || "", modelData.model || ""].filter(function(part) { return part !== "" }).join("  ·  ")

                        objectName: "providerCard"
                        Layout.fillWidth: true
                        Layout.fillHeight: true
                        implicitHeight: cardBody.implicitHeight + 24
                        color: theme.background
                        border.color: theme.colors.selection
                        border.width: 1
                        radius: theme.radius
                        clip: true

                        Rectangle {
                            objectName: "providerRail"
                            width: 3
                            x: board.rightToLeft ? parent.width - width : 0
                            anchors.top: parent.top
                            anchors.bottom: parent.bottom
                            color: board.vendorColor(modelData.id || "")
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
                                        font.pixelSize: 18
                                        font.bold: true
                                        color: theme.foreground
                                    }
                                    Label {
                                        objectName: "providerSubtitle"
                                        Layout.fillWidth: true
                                        visible: card.subtitle !== ""
                                        text: card.subtitle
                                        elide: Text.ElideRight
                                        font.pixelSize: 12
                                        color: theme.boardNote
                                    }
                                }

                                Rectangle {
                                    visible: (modelData.pill || "") !== ""
                                    implicitWidth: pillLabel.implicitWidth + 16
                                    implicitHeight: pillLabel.implicitHeight + 8
                                    radius: theme.radius
                                    color: theme.background
                                    border.width: 1
                                    border.color: card.badgeColor

                                    Label {
                                        id: pillLabel
                                        objectName: "providerPill"
                                        anchors.centerIn: parent
                                        text: modelData.pill || ""
                                        color: card.badgeColor
                                        font.pixelSize: 12
                                        font.bold: true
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
                                visible: (modelData.hint || "") !== ""
                                text: modelData.hint || ""
                                wrapMode: Text.Wrap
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

                            RowLayout {
                                visible: modelData.switchTo && modelData.switchTo.length > 0 && !card.confirming
                                spacing: 8

                                Button {
                                    objectName: "switchProvider"
                                    text: qsTr("Switch")
                                    Material.roundedScale: theme.radius
                                    onClicked: board.confirmingProviderId = modelData.id || ""
                                }
                            }

                            ColumnLayout {
                                objectName: "switchConfirm"
                                visible: card.confirming
                                Layout.fillWidth: true
                                spacing: 4

                                Label {
                                    Layout.fillWidth: true
                                    visible: modelData.switchTo && modelData.switchTo.length > 0
                                    text: qsTr("Confirm switch to %1").arg(modelData.switchTo && modelData.switchTo.length > 0 ? modelData.switchTo[0].name : "")
                                    wrapMode: Text.Wrap
                                    color: theme.foreground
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
                                            board.confirmingProviderId = ""
                                        }
                                    }
                                    Button {
                                        objectName: "cancelSwitch"
                                        text: qsTr("Cancel")
                                        Material.roundedScale: theme.radius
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
