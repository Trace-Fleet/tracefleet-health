import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "ProviderState.js" as ProviderState

// Starts one brand-new T3 thread on the provider whose card opened it. The
// draft stays when the composer closes, and clears once its thread exists.
Popup {
    id: composer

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
            prompt.forceActiveFocus(Qt.TabFocusReason)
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
            font.pixelSize: 18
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
                    font.pixelSize: 12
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
                font.pixelSize: 12
                color: theme.boardNote
            }
        }
        Note {
            objectName: "taskSafety"
            text: qsTr("Starts a brand-new T3 thread. It never messages or interrupts a running one.")
            font.pixelSize: 12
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
                font.pixelSize: 12
            }
            ComboBox {
                id: picker
                objectName: "taskProject"
                Layout.fillWidth: true
                implicitHeight: 40
                enabled: !composer.dispatching && count > 0
                model: backend.taskProjects
                textRole: "title"
                valueRole: "id"
                displayText: composer.project ? composer.project.title : "–"
                onActivated: composer.projectId = currentValue
                Accessible.name: qsTr("Project")

                Binding {
                    target: picker
                    property: "currentIndex"
                    value: backend.taskProjects.findIndex(function (entry) { return entry.id === composer.projectId })
                }

                background: Rectangle {
                    radius: theme.radius
                    color: theme.background
                    border.width: picker.visualFocus || picker.popup.visible ? 2 : 1
                    border.color: picker.visualFocus || picker.popup.visible ? theme.foreground : theme.secondary
                }
                indicator: Text {
                    x: picker.mirrored ? 12 : picker.width - width - 12
                    y: (picker.height - height) / 2
                    text: "▾"
                    font: picker.font
                    color: theme.foreground
                }
                contentItem: Text {
                    leftPadding: picker.mirrored ? 28 : 12
                    rightPadding: picker.mirrored ? 12 : 28
                    text: picker.displayText
                    textFormat: Text.PlainText
                    font: picker.font
                    color: theme.foreground
                    elide: Text.ElideRight
                    verticalAlignment: Text.AlignVCenter
                }
                delegate: ItemDelegate {
                    id: projectRow
                    required property var modelData
                    required property int index
                    objectName: "taskProjectRow"
                    width: ListView.view ? ListView.view.width : 0
                    highlighted: picker.highlightedIndex === index
                    Accessible.name: modelData.title
                    background: Rectangle {
                        radius: theme.radius
                        color: theme.background
                        border.width: projectRow.highlighted ? 2 : 0
                        border.color: theme.foreground
                    }
                    contentItem: Column {
                        Text {
                            width: parent.width
                            text: projectRow.modelData.title
                            textFormat: Text.PlainText
                            font: picker.font
                            color: theme.foreground
                            elide: Text.ElideRight
                        }
                        Text {
                            width: parent.width
                            text: projectRow.modelData.path
                            textFormat: Text.PlainText
                            font.pixelSize: 11
                            color: theme.boardNote
                            elide: Text.ElideMiddle
                        }
                    }
                }
                popup: Popup {
                    objectName: "taskProjectMenu"
                    y: picker.height + 4
                    width: picker.width
                    padding: 6
                    background: Rectangle {
                        color: theme.background
                        border.width: 1
                        border.color: theme.foreground
                        radius: theme.radius
                    }
                    contentItem: ListView {
                        implicitHeight: Math.min(contentHeight, 220)
                        clip: true
                        model: picker.delegateModel
                        currentIndex: picker.highlightedIndex
                    }
                }
            }
            Label {
                objectName: "taskProjectPath"
                Layout.fillWidth: true
                visible: composer.project !== null
                text: composer.project ? composer.project.path : ""
                textFormat: Text.PlainText
                elide: Text.ElideMiddle
                font.pixelSize: 11
                color: theme.boardNote
            }

            Note {
                text: qsTr("Prompt")
                font.pixelSize: 12
            }
            ScrollView {
                id: promptScroll
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 56
                Layout.preferredHeight: 150
                contentWidth: availableWidth
                background: Rectangle {
                    radius: theme.radius
                    color: theme.background
                    border.width: prompt.activeFocus ? 2 : 1
                    border.color: prompt.activeFocus ? theme.foreground : theme.secondary

                    Label {
                        objectName: "taskPlaceholder"
                        x: 10
                        y: 10
                        width: parent.width - 20
                        visible: prompt.text === "" && prompt.preeditText === ""
                        text: qsTr("What should %1 do?").arg(composer.providerName)
                        elide: Text.ElideRight
                        color: theme.boardNote
                    }
                }

                TextArea {
                    id: prompt
                    objectName: "taskPrompt"
                    focus: true
                    padding: 10
                    topPadding: 10
                    bottomPadding: 10
                    background: null
                    readOnly: composer.dispatching
                    textFormat: TextEdit.PlainText
                    wrapMode: TextEdit.Wrap
                    color: theme.foreground
                    selectionColor: theme.colors ? theme.controlFill(true) : theme.foreground
                    selectedTextColor: theme.colors ? theme.controlInk(true) : theme.background
                    Accessible.name: qsTr("Prompt")

                    Keys.onPressed: function (event) {
                        if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && event.modifiers & Qt.ControlModifier) {
                            composer.submit()
                            event.accepted = true
                        } else if (event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) {
                            const forward = event.key === Qt.Key_Tab
                            prompt.nextItemInFocusChain(forward).forceActiveFocus(forward ? Qt.TabFocusReason : Qt.BacktabFocusReason)
                            event.accepted = true
                        }
                    }
                }
            }
            Note {
                objectName: "taskHint"
                visible: composer.phase !== "failed"
                text: composer.phase === "loading" ? qsTr("Reading T3 projects…")
                      : composer.dispatching ? qsTr("Starting the thread…")
                      : qsTr("Ctrl+Enter starts the task. Esc closes this and keeps the draft.")
                font.pixelSize: 12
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
