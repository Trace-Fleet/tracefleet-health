.pragma library

// The words a provider card shows for its state. The status and fleet JSON
// send the English pill; each catalog translates these six. A state this
// file does not know keeps the pill as sent.
function pill(state, sent) {
    switch (state) {
    case "normal":
        return qsTr("Normal")
    case "failing":
        return qsTr("Failing")
    case "slower":
        return qsTr("Slower than usual")
    case "learning":
        return qsTr("Still learning")
    case "idle":
        return qsTr("Idle")
    case "notReporting":
        return qsTr("Not reporting")
    }
    return sent
}
