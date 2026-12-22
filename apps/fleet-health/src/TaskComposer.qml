import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "ProviderState.js" as ProviderState

// Starts one brand-new T3 thread on the provider whose card opened it. The
// draft stays when the composer closes, and clears once its thread exists.
Popup {
    id: composer
    Binding { target: composer.enter; property: "enabled"; value: !preferences.reducedMotion }
    Binding { target: composer.exit; property: "enabled"; value: !preferences.reducedMotion }

    property string providerId: ""
    property string providerName: ""
    property string providerRole: ""
    property string projectId: ""
    // A task that ended while the composer was closed still has to be shown.
    property bool unseenResult: false
    property bool copied: false
    property Item opener: null

    readonly property string phase: backend.taskPhase
    readonly property bool dispatching: phase === "dispatching"
    readonly property bool started: phase === "started"
    readonly property var target: backend.taskTargets[providerId] || null
    readonly property var project: backend.taskProjects.find(function (entry) { return entry.id === projectId }) || null
    readonly property bool canSubmit: (phase === "ready" || phase === "failed") && target !== null && project !== null
                                      && prompt.text.trim() !== ""

    function openFor(button, id, name, role) {
        opener = button
        if (id !== providerId || !(dispatching || unseenResult)) {
            providerId = id
            providerName = name
            providerRole = role
            backend.loadTaskProjects()
        }
        unseenResult = false
        open()
        focusCurrent()
    }

    function submit() {
        if (canSubmit)
            backend.startTask(providerId, projectId, prompt.text)
    }

    function focusCurrent() {
        if (!started)
            prompt.focusField(Qt.TabFocusReason)
        else if (openThread.visible)
            openThread.forceActiveFocus(Qt.TabFocusReason)
        else
            copyThread.forceActiveFocus(Qt.TabFocusReason)
    }

    function keepProject() {
        if (project === null)
            projectId = backend.taskProjects.length > 0 ? backend.taskProjects[0].id : ""
    }

    objectName: "taskComposer"
    parent: Overlay.overlay
    anchors.centerIn: parent
    width: Math.min(560, (parent ? parent.width : 560) - 16)
    height: Math.min(implicitHeight, (parent ? parent.height : implicitHeight) - 16)
    padding: 20
    modal: true
    focus: true

    onPhaseChanged: {
        copied = false
        if (phase === "ready")
            keepProject()
        if (phase === "started")
            prompt.clear()
        if (visible)
            Qt.callLater(focusCurrent)
        else
            unseenResult = phase === "started" || phase === "failed"
    }

    // Without a keyboard focus reason, Space would refresh the board instead of pressing the button.
    onClosed: if (opener) {
        opener.forceActiveFocus(Qt.TabFocusReason)
        opener.focusReason = Qt.TabFocusReason
    }

    background: Rectangle {
        color: theme.background
        border.width: 1
        border.color: theme.foreground
        radius: theme.radius
    }

    component Note: Label {
        Layout.fillWidth: true
        visible: text !== ""
        wrapMode: Text.Wrap
        textFormat: Text.PlainText
        color: theme.foreground
    }

    contentItem: ColumnLayout {
        spacing: 8
        LayoutMirroring.enabled: Qt.application.layoutDirection === Qt.RightToLeft
        LayoutMirroring.childrenInherit: true

        Note {
            objectName: "taskTitle"
            text: qsTr("New T3 task on %1").arg(composer.providerName)
            font.pixelSize: Math.round(18 * preferences.textScale / 100)
            font.bold: true
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            Rectangle {
                visible: composer.target !== null
                implicitWidth: targetLabel.implicitWidth + 16
                implicitHeight: targetLabel.implicitHeight + 8
                Layout.maximumWidth: 340
                radius: theme.radius
                color: theme.background
                border.width: 1
                border.color: theme.colors ? theme.vendorMark(composer.providerId) : theme.foreground

                Label {
                    id: targetLabel
                    objectName: "taskTarget"
                    anchors.fill: parent
                    anchors.margins: 4
                    anchors.leftMargin: 8
                    anchors.rightMargin: 8
                    text: composer.target ? composer.target.instance + "  ·  " + composer.target.model : ""
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    font.bold: true
                    color: theme.foreground
                }
            }
            Label {
                objectName: "taskRole"
                Layout.fillWidth: true
                visible: composer.providerRole !== ""
                text: qsTr("Best for %1").arg(ProviderState.role(composer.providerRole))
                elide: Text.ElideRight
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
                color: theme.boardNote
            }
        }
        Note {
            objectName: "taskSafety"
            text: qsTr("Starts a brand-new T3 thread. It never messages or interrupts a running one.")
            font.pixelSize: Math.round(12 * preferences.textScale / 100)
            color: theme.boardNote
        }
        Note {
            objectName: "taskProblem"
            visible: text !== "" && composer.phase !== "failed"
            text: ProviderState.taskProblem(backend.taskProblem)
            font.bold: true
            color: theme.colors ? theme.severityInk("warning") : theme.foreground
        }

        ColumnLayout {
            objectName: "taskForm"
            visible: !composer.started
            spacing: 6

            Note {
                text: qsTr("Project")
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
            }
            PaletteComboBox {
                objectName: "taskProject"
                rowName: "taskProjectRow"
                menuName: "taskProjectMenu"
                Layout.fillWidth: true
                enabled: !composer.dispatching && count > 0
                entries: backend.taskProjects
                selected: composer.projectId
                subtitleOf: function (entry) { return entry.path }
                onPicked: function (key) { composer.projectId = key }
                Accessible.name: qsTr("Project")
            }
            Label {
                objectName: "taskProjectPath"
                Layout.fillWidth: true
                visible: composer.project !== null
                text: composer.project ? composer.project.path : ""
                textFormat: Text.PlainText
                elide: Text.ElideMiddle
                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                color: theme.boardNote
            }

            Note {
                text: qsTr("Prompt")
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
            }
            PaletteTextArea {
                id: prompt
                areaName: "taskPrompt"
                placeholderName: "taskPlaceholder"
                hint: qsTr("What should %1 do?").arg(composer.providerName)
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 56
                Layout.preferredHeight: 150
                readOnly: composer.dispatching
                Accessible.name: qsTr("Prompt")
                onSubmitted: composer.submit()
            }
            Note {
                objectName: "taskHint"
                visible: composer.phase !== "failed"
                text: composer.phase === "loading" ? qsTr("Reading T3 projects…")
                      : composer.dispatching ? qsTr("Starting the thread…")
                      : qsTr("Ctrl+Enter starts the task. Esc closes this and keeps the draft.")
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
                color: theme.boardNote
            }
        }

        Note {
            objectName: "taskError"
            visible: composer.phase === "failed"
            text: qsTr("Could not start the task.")
            font.bold: true
            color: theme.colors ? theme.ink("red") : theme.foreground
        }
        Note {
            objectName: "taskDetail"
            text: backend.taskDetail
            maximumLineCount: 3
            elide: Text.ElideRight
        }

        ColumnLayout {
            visible: composer.started
            spacing: 4

            Note {
                objectName: "taskStarted"
                text: qsTr("Started a new thread on %1.").arg(composer.providerName)
                font.bold: true
            }
            Note {
                objectName: "taskThreadId"
                text: qsTr("Thread ID: %1").arg(backend.taskThread.threadId || "")
                wrapMode: Text.WrapAnywhere
            }
        }

        Flow {
            Layout.fillWidth: true
            Layout.topMargin: 4
            spacing: 8

            PaletteButton {
                objectName: "startTask"
                visible: !composer.started
                text: composer.dispatching ? qsTr("Starting…") : qsTr("Start task")
                accented: composer.canSubmit
                enabled: composer.canSubmit
                onClicked: composer.submit()
            }
            PaletteButton {
                id: openThread
                objectName: "openTaskThread"
                visible: composer.started && (backend.taskThread.url || "") !== ""
                text: qsTr("Open in T3")
                accented: true
                onClicked: Qt.openUrlExternally(backend.taskThread.url)
            }
            PaletteButton {
                id: copyThread
                objectName: "copyTaskThread"
                visible: composer.started
                text: composer.copied ? qsTr("Copied") : qsTr("Copy thread ID")
                onClicked: {
                    backend.copyTaskThreadId()
                    composer.copied = true
                }
            }
            PaletteButton {
                objectName: "closeTask"
                text: qsTr("Close")
                onClicked: composer.close()
            }
        }
    }
}
