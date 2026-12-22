import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

// Scrubs the fleet map back through the store and flight snapshots. The
// engine answers each cursor, so this view only asks for a position.
ColumnLayout {
    id: replay
    spacing: 12

    readonly property var incidentChoices: [{ id: "", label: qsTr("Whole history") }].concat(
        backend.replayIncidents.map(function(item) {
            return { id: item.name || "", label: (item.reason || "") + "  ·  " + replay.stamp(item.toAt) }
        }))
    readonly property string positionText: backend.replay.at ? stamp(backend.replay.at) : qsTr("no calls yet")

    function stamp(iso) {
        if (!iso)
            return qsTr("unknown")
        return Qt.formatDateTime(new Date(iso), Qt.DefaultLocaleShortDate)
    }

    function choiceIndex(choices, id) {
        for (var i = 0; i < choices.length; i++)
            if (choices[i].id === id)
                return i
        return 0
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: 8

        ComboBox {
            id: incidentFilter
            FocusRing {}
            font.pixelSize: Math.round(16 * preferences.textScale / 100)
            Binding { target: incidentFilter.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
            Binding { target: incidentFilter.popup.exit; property: "enabled"; value: !preferences.reducedMotion }
            objectName: "replayIncident"
            Layout.preferredWidth: Math.round(280 * preferences.textScale / 100)
            model: replay.incidentChoices
            textRole: "label"
            valueRole: "id"
            onActivated: backend.replayIncident = currentValue
            Binding {
                target: incidentFilter
                property: "currentIndex"
                value: replay.choiceIndex(replay.incidentChoices, backend.replayIncident)
            }
        }

        ComboBox {
            id: replayWindow
            FocusRing {}
            font.pixelSize: Math.round(16 * preferences.textScale / 100)
            Binding { target: replayWindow.popup.enter; property: "enabled"; value: !preferences.reducedMotion }
            Binding { target: replayWindow.popup.exit; property: "enabled"; value: !preferences.reducedMotion }
            objectName: "replayWindow"
            Layout.preferredWidth: Math.round(100 * preferences.textScale / 100)
            model: backend.mapWindows
            onActivated: backend.mapWindow = currentText
            Binding {
                target: replayWindow
                property: "currentIndex"
                value: Math.max(0, backend.mapWindows.indexOf(backend.mapWindow))
            }
        }

        Item { Layout.fillWidth: true }

        PaletteButton {
            objectName: "replayLive"
            text: qsTr("Live")
            onClicked: backend.setReplayCursor(backend.replayCount)
        }
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: 8

        PaletteButton {
            objectName: "replayEarlier"
            text: qsTr("Earlier")
            enabled: backend.replayCursor > 0
            onClicked: backend.setReplayCursor(backend.replayCursor - 1)
        }

        Slider {
            id: scrubber
            FocusRing {}
            objectName: "replayScrubber"
            Layout.fillWidth: true
            from: 0
            to: Math.max(0, backend.replayCount)
            stepSize: 1
            snapMode: Slider.SnapAlways
            enabled: backend.replayCount > 0
            onMoved: backend.setReplayCursor(Math.round(value))
            Binding {
                target: scrubber
                property: "value"
                value: Math.min(backend.replayCursor, scrubber.to)
                when: !scrubber.pressed
            }
        }

        PaletteButton {
            objectName: "replayLater"
            text: qsTr("Later")
            enabled: backend.replayCursor < backend.replayCount
            onClicked: backend.setReplayCursor(backend.replayCursor + 1)
        }
    }

    Label {
        objectName: "replayPosition"
        Layout.fillWidth: true
        text: qsTr("Cursor %1 of %2  ·  %3").arg(backend.replayCursor).arg(backend.replayCount).arg(replay.positionText)
        color: theme.secondary
        wrapMode: Text.Wrap
    }

    Label {
        objectName: "replayError"
        Layout.fillWidth: true
        visible: backend.replayError !== ""
        text: backend.replayError
        color: theme.ink("red")
        wrapMode: Text.Wrap
    }

    Label {
        objectName: "replayDetail"
        Layout.fillWidth: true
        visible: backend.replayDetail !== ""
        text: backend.replayDetail
        color: theme.boardNote
        wrapMode: Text.Wrap
    }

    FleetMapView {
        objectName: "replayMap"
        Layout.fillWidth: true
        Layout.fillHeight: true
        map: backend.replay.fleet || null
        failed: backend.replayError !== ""
    }
}
