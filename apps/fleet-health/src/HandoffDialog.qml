import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import "ProviderState.js" as ProviderState

// Passes work to the provider whose card opened it: hand a stopped thread over,
// or ask for a read-only review. Drafts stay when it closes, and a result that
// arrives meanwhile is shown the next time it opens.
Popup {
    id: dialog
    Binding { target: dialog.enter; property: "enabled"; value: !preferences.reducedMotion }
    Binding { target: dialog.exit; property: "enabled"; value: !preferences.reducedMotion }

    property string providerId: ""
    property string providerName: ""
    property string providerRole: ""
    property string tab: "handoff"
    property string unseenTab: ""
    property string threadId: ""
    property string worktreePath: ""
    property string kind: "diff-review"
    property string copied: ""
    property Item opener: null

    readonly property bool handing: tab === "handoff"
    readonly property var flow: handing ? backend.handoff : backend.review
    readonly property string handoffPhase: backend.handoff.phase
    readonly property string reviewPhase: backend.review.phase
    readonly property bool busy: handoffPhase === "running" || reviewPhase === "running"
    readonly property bool running: flow.phase === "running"
    readonly property bool done: flow.phase === "done"
    readonly property bool failed: flow.phase === "failed"
    readonly property var threads: backend.handoff.choices.threads || []
    readonly property var worktrees: backend.review.choices.worktrees || []
    readonly property var thread: threads.find(function (entry) { return entry.threadId === threadId }) || null
    readonly property var worktree: worktrees.find(function (entry) { return entry.path === worktreePath }) || null
    readonly property var target: (backend.handoff.choices.providers || {})[providerId] || null
    readonly property var reviewer: (backend.review.choices.targets || []).find(function (entry) { return entry.provider === providerId }) || null
    readonly property bool settled: flow.phase === "ready" || failed
    readonly property bool canSubmit: settled && (handing ? target !== null && thread !== null && thread.eligible === true
                                                          : reviewer !== null && reviewer.available === true && worktree !== null)

    function openFor(button, id, name, role) {
        opener = button
        if (id !== providerId || !(busy || unseenTab !== "")) {
            if (id !== providerId)
                tab = "handoff"
            providerId = id
            providerName = name
            providerRole = role
            backend.handoff.load()
            backend.review.load()
        } else if (unseenTab !== "") {
            tab = unseenTab
        }
        unseenTab = ""
        open()
        focusCurrent()
    }

    function submit() {
        if (!canSubmit)
            return
        if (handing)
            backend.startHandoff(threadId, providerId, nextSteps.text)
        else
            backend.startReview(providerId, kind, worktreePath, question.text)
    }

    function focusCurrent() {
        if (!done)
            (handing ? nextSteps : question).focusField(Qt.TabFocusReason)
        else if (openThread.visible)
            openThread.forceActiveFocus(Qt.TabFocusReason)
        else
            copyResult.forceActiveFocus(Qt.TabFocusReason)
    }

    function ended(which, phase) {
        if (phase === "running")
            copied = ""
        if (phase !== "done" && phase !== "failed")
            return
        if (phase === "done")
            (which === "handoff" ? nextSteps : question).clear()
        if (!visible)
            unseenTab = which
        else if (tab === which)
            Qt.callLater(focusCurrent)
    }

    function keepThread() {
        if (threads.some(function (entry) { return entry.threadId === threadId }))
            return
        const first = threads.find(function (entry) { return entry.eligible }) || threads[0]
        threadId = first ? first.threadId : ""
    }

    function keepWorktree() {
        if (!worktrees.some(function (entry) { return entry.path === worktreePath }))
            worktreePath = worktrees.length > 0 ? worktrees[0].path : ""
    }

    function threadLine(entry) {
        return ProviderState.threadBlocked(entry.blocked || "") || (entry.branch || "–") + "  ·  " + entry.project
    }

    onHandoffPhaseChanged: ended("handoff", handoffPhase)
    onReviewPhaseChanged: ended("review", reviewPhase)
    onThreadsChanged: keepThread()
    onWorktreesChanged: keepWorktree()

    objectName: "handoffDialog"
    parent: Overlay.overlay
    anchors.centerIn: parent
    width: Math.min(560, (parent ? parent.width : 560) - 16)
    height: Math.min(implicitHeight, (parent ? parent.height : implicitHeight) - 16)
    padding: 20
    modal: true
    focus: true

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

    component Small: Note {
        font.pixelSize: Math.round(12 * preferences.textScale / 100)
        color: theme.boardNote
    }

    component Tab: PaletteButton {
        id: tabButton
        property string name: ""
        checkable: true
        autoExclusive: true
        onClicked: dialog.tab = name

        Binding {
            target: tabButton
            property: "checked"
            value: dialog.tab === tabButton.name
        }
    }

    contentItem: ColumnLayout {
        spacing: 8
        LayoutMirroring.enabled: Qt.application.layoutDirection === Qt.RightToLeft
        LayoutMirroring.childrenInherit: true

        Note {
            objectName: "handoffTitle"
            text: dialog.handing ? qsTr("Hand off work to %1").arg(dialog.providerName)
                                 : qsTr("Ask %1 for a review").arg(dialog.providerName)
            font.pixelSize: Math.round(18 * preferences.textScale / 100)
            font.bold: true
        }
        RowLayout {
            Layout.fillWidth: true
            spacing: 8

            Tab {
                objectName: "handoffTab"
                name: "handoff"
                text: qsTr("Hand off")
            }
            Tab {
                objectName: "reviewTab"
                name: "review"
                text: qsTr("Read-only review")
            }
            Label {
                objectName: "handoffTarget"
                Layout.fillWidth: true
                text: dialog.handing ? (dialog.target ? dialog.target.instance + "  ·  " + dialog.target.model : "")
                      : dialog.reviewer === null ? ""
                      : dialog.reviewer.available ? qsTr("%1 is installed").arg(dialog.reviewer.cli)
                      : qsTr("%1 is not installed").arg(dialog.reviewer.cli)
                textFormat: Text.PlainText
                elide: Text.ElideRight
                horizontalAlignment: Text.AlignRight
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
                font.bold: true
                color: theme.foreground
            }
        }
        Small {
            objectName: "handoffRole"
            visible: dialog.providerRole !== "" && !dialog.done && !dialog.failed
            text: qsTr("Best for %1").arg(ProviderState.role(dialog.providerRole))
        }
        Small {
            objectName: "handoffSafety"
            visible: !dialog.done && !dialog.failed
            text: dialog.handing
                  ? qsTr("Commits the stopped thread's unfinished work on its branch, then starts a new thread in the same folder. It never stops a running thread.")
                  : qsTr("Sends the branch's diff to %1's own command. It changes no files and can run while a thread works.").arg(dialog.providerName)
        }
        Note {
            objectName: "handoffProblem"
            visible: text !== "" && !dialog.failed && !dialog.done
            text: !dialog.handing && dialog.reviewer !== null && !dialog.reviewer.available
                  ? qsTr("Install the %1 command, or open this from another card.").arg(dialog.reviewer.cli)
                  : ProviderState.taskProblem(dialog.flow.problem)
            font.bold: true
            color: theme.colors ? theme.severityInk("warning") : theme.foreground
        }

        ColumnLayout {
            objectName: "handoffForm"
            visible: dialog.handing && !dialog.done
            spacing: 6

            PaletteComboBox {
                objectName: "handoffThread"
                rowName: "handoffThreadRow"
                menuName: "handoffThreadMenu"
                Layout.fillWidth: true
                enabled: !dialog.running && count > 0
                keyRole: "threadId"
                entries: dialog.threads
                selected: dialog.threadId
                subtitleOf: dialog.threadLine
                onPicked: function (key) { dialog.threadId = key }
                Accessible.name: qsTr("Thread to hand off")
            }
            Label {
                objectName: "handoffThreadLine"
                readonly property bool blocked: dialog.thread !== null && !dialog.thread.eligible
                Layout.fillWidth: true
                visible: dialog.thread !== null
                text: dialog.thread ? dialog.threadLine(dialog.thread) : ""
                textFormat: Text.PlainText
                wrapMode: blocked ? Text.Wrap : Text.NoWrap
                elide: blocked ? Text.ElideNone : Text.ElideRight
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
                font.bold: blocked
                color: blocked && theme.colors ? theme.severityInk("warning") : theme.boardNote
            }
            PaletteTextArea {
                id: nextSteps
                areaName: "handoffNext"
                placeholderName: "handoffNextHint"
                hint: qsTr("Next steps for %1 (optional)").arg(dialog.providerName)
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 56
                Layout.preferredHeight: 120
                readOnly: dialog.running
                Accessible.name: qsTr("Next steps")
                onSubmitted: dialog.submit()
            }
        }

        ColumnLayout {
            objectName: "reviewForm"
            visible: !dialog.handing && !dialog.done
            spacing: 6

            PaletteComboBox {
                objectName: "reviewWorktree"
                rowName: "reviewWorktreeRow"
                menuName: "reviewWorktreeMenu"
                Layout.fillWidth: true
                enabled: !dialog.running && count > 0
                keyRole: "path"
                entries: dialog.worktrees
                selected: dialog.worktreePath
                subtitleOf: function (entry) { return (entry.branch ? entry.branch + "  ·  " : "") + entry.path }
                onPicked: function (key) { dialog.worktreePath = key }
                Accessible.name: qsTr("Branch to review")
            }
            Label {
                objectName: "reviewWorktreeLine"
                Layout.fillWidth: true
                visible: dialog.worktree !== null
                text: dialog.worktree ? (dialog.worktree.branch ? dialog.worktree.branch + "  ·  " : "") + dialog.worktree.path : ""
                textFormat: Text.PlainText
                elide: Text.ElideMiddle
                font.pixelSize: Math.round(12 * preferences.textScale / 100)
                color: theme.boardNote
            }
            Flow {
                Layout.fillWidth: true
                spacing: 8

                Repeater {
                    model: ["diff-review", "security-review", "second-opinion"]

                    PaletteButton {
                        id: kindButton
                        required property string modelData
                        objectName: "reviewKind"
                        checkable: true
                        autoExclusive: true
                        enabled: !dialog.running
                        text: ProviderState.reviewKind(modelData)
                        onClicked: dialog.kind = modelData

                        Binding {
                            target: kindButton
                            property: "checked"
                            value: dialog.kind === kindButton.modelData
                        }
                    }
                }
            }
            PaletteTextArea {
                id: question
                areaName: "reviewQuestion"
                placeholderName: "reviewQuestionHint"
                hint: qsTr("Anything %1 should look at? (optional)").arg(dialog.providerName)
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 48
                Layout.preferredHeight: 80
                readOnly: dialog.running
                Accessible.name: qsTr("Question")
                onSubmitted: dialog.submit()
            }
        }

        Small {
            objectName: "handoffHint"
            visible: !dialog.done && !dialog.failed
            text: dialog.flow.phase === "loading" ? (dialog.handing ? qsTr("Reading T3 threads…") : qsTr("Reading what can be reviewed…"))
                  : dialog.running ? (dialog.handing ? qsTr("Saving the work and starting the thread…")
                                                     : qsTr("%1 is reading the diff. This can take a few minutes.").arg(dialog.providerName))
                  : dialog.handing ? qsTr("Ctrl+Enter hands off. Esc closes this and keeps the draft.")
                  : qsTr("Ctrl+Enter starts the review. Esc closes this and keeps the draft.")
        }
        Note {
            objectName: "handoffError"
            visible: dialog.failed
            text: dialog.handing ? qsTr("Could not hand off the work.") : qsTr("Could not finish the review.")
            font.bold: true
            color: theme.colors ? theme.ink("red") : theme.foreground
        }
        Note {
            objectName: "handoffDetail"
            visible: text !== "" && !dialog.done
            text: dialog.flow.detail
            wrapMode: Text.WrapAtWordBoundaryOrAnywhere
            maximumLineCount: dialog.handing ? 5 : 3
            elide: Text.ElideRight
        }

        ColumnLayout {
            visible: dialog.handing && dialog.done
            spacing: 4

            Note {
                objectName: "handoffDone"
                text: qsTr("Handed off to %1.").arg(dialog.providerName)
                font.bold: true
            }
            Note {
                objectName: "handoffThreadId"
                text: qsTr("Thread ID: %1").arg(backend.handoff.result.threadId || "")
                wrapMode: Text.WrapAnywhere
            }
            Note {
                objectName: "handoffCommit"
                text: (backend.handoff.result.createdCommit === true ? qsTr("Saved as commit %1 on %2.") : qsTr("Nothing to commit. %2 is at %1."))
                          .arg((backend.handoff.result.commitSha || "").slice(0, 12)).arg(backend.handoff.result.branch || "")
                wrapMode: Text.WrapAtWordBoundaryOrAnywhere
            }
            Small {
                objectName: "handoffNotePath"
                text: qsTr("Note: %1").arg(backend.handoff.result.handoffPath || "")
                wrapMode: Text.WrapAnywhere
            }
        }
        ColumnLayout {
            visible: !dialog.handing && dialog.done
            spacing: 6

            Note {
                objectName: "reviewDone"
                text: backend.review.result.truncated === true
                      ? qsTr("%1 reviewed the first 48 KiB of the diff.").arg(dialog.providerName)
                      : qsTr("%1 reviewed %2.").arg(dialog.providerName).arg(backend.review.result.branch || backend.review.result.worktreePath || "")
                wrapMode: Text.WrapAtWordBoundaryOrAnywhere
                font.bold: true
            }
            PaletteTextArea {
                areaName: "reviewOutput"
                text: backend.review.result.output || ""
                readOnly: true
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumHeight: 80
                Layout.preferredHeight: 260
                Accessible.name: qsTr("Review")
            }
            Small {
                objectName: "reviewNoBase"
                visible: backend.review.result.uncommittedOnly === true
                text: qsTr("No base branch was found, so only uncommitted changes were reviewed.")
                font.bold: true
                color: theme.colors ? theme.severityInk("warning") : theme.foreground
            }
            Small {
                objectName: "reviewPath"
                text: qsTr("Report: %1").arg(backend.review.result.outputPath || "")
                wrapMode: Text.WrapAnywhere
            }
        }

        Flow {
            Layout.fillWidth: true
            Layout.topMargin: 4
            spacing: 8

            PaletteButton {
                objectName: "startHandoff"
                visible: !dialog.done
                text: dialog.handing ? (dialog.running ? qsTr("Handing off…") : qsTr("Hand off now"))
                                     : (dialog.running ? qsTr("Reviewing…") : qsTr("Start review"))
                accented: dialog.canSubmit
                enabled: dialog.canSubmit
                onClicked: dialog.submit()
            }
            PaletteButton {
                id: openThread
                objectName: "openHandoffThread"
                visible: dialog.handing && dialog.done && (backend.handoff.result.link || "") !== ""
                text: qsTr("Open in T3")
                accented: true
                onClicked: Qt.openUrlExternally(backend.handoff.result.link)
            }
            PaletteButton {
                id: copyResult
                objectName: "copyHandoffResult"
                visible: dialog.done
                text: dialog.copied === dialog.tab ? qsTr("Copied") : dialog.handing ? qsTr("Copy thread ID") : qsTr("Copy report path")
                onClicked: {
                    dialog.flow.copy(dialog.handing ? "threadId" : "outputPath")
                    dialog.copied = dialog.tab
                }
            }
            PaletteButton {
                objectName: "closeHandoff"
                text: qsTr("Close")
                onClicked: dialog.close()
            }
        }
    }
}
