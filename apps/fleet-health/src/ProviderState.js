.pragma library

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
