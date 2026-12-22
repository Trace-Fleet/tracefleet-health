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

const GLYPHS = {
    normal: "\u2713",
    slower: "\u25B2",
    failing: "\u25C6",
    learning: "\u25A1",
    idle: "\u25CB",
    notReporting: "\u25CB",
    finished: "\u25CF"
}

function glyph(state) {
    return GLYPHS[state] || GLYPHS.idle
}

const SESSION_STATES = { failed: "failing", stuck: "slower", running: "normal", finished: "finished" }

function sessionState(status) {
    return SESSION_STATES[status] || "idle"
}

function role(sent) {
    switch (sent) {
    case "UI & architecture":
        return qsTr("UI & architecture")
    case "implementation & tests":
        return qsTr("implementation & tests")
    case "security & review":
        return qsTr("security & review")
    case "large-context research":
        return qsTr("large-context research")
    }
    return sent
}

function quotaLeft(window, percent) {
    switch (window) {
    case "session":
        return qsTr("%1% of session quota left").arg(percent)
    case "weekly":
        return qsTr("%1% of weekly quota left").arg(percent)
    case "monthly":
        return qsTr("%1% of monthly quota left").arg(percent)
    }
    return qsTr("Quota not reported")
}

function level(id) {
    switch (id) {
    case "degraded":
        return qsTr("Avoid for now")
    case "low":
        return qsTr("Near quota")
    case "underused":
        return qsTr("Underused")
    case "open":
        return qsTr("Has headroom")
    }
    return ""
}

function headroom(room) {
    if (!room || !room.level)
        return ""
    const left = quotaLeft(room.window, room.leftPercent)
    const quota = room.stale ? qsTr("%1 (last known)").arg(left) : left
    const word = level(room.level)
    return word === "" ? quota : word + "  ·  " + quota
}

function taskProblem(code) {
    switch (code) {
    case "noCli":
        return qsTr("The t3 command was not found. Install T3 Code, then open this again.")
    case "noData":
        return qsTr("T3 Code has no data here yet. Open T3 Code, add a project, then open this again.")
    case "unreadable":
        return qsTr("T3 Code's project list could not be read. Restart T3 Code, then open this again.")
    case "noProjects":
        return qsTr("T3 Code has no active projects. Add one in T3 Code, then open this again.")
    case "stopped":
        return qsTr("T3 Code is not running. Start it before you start the task.")
    case "failed":
        return qsTr("Could not read T3 projects.")
    case "noThreads":
        return qsTr("T3 Code has no threads to hand off.")
    case "threadsFailed":
        return qsTr("Could not read T3 threads.")
    case "targetsFailed":
        return qsTr("Could not read what can be reviewed.")
    }
    return ""
}

function threadBlocked(code) {
    switch (code) {
    case "running":
        return qsTr("Still running. Let it finish, or stop it in T3 Code.")
    case "resumes":
        return qsTr("It resumes by itself when its usage limit resets. Stop that in T3 Code first.")
    case "shared":
        return qsTr("Another thread is running in the same worktree.")
    case "missing":
        return qsTr("Its worktree folder no longer exists.")
    case "git":
        return qsTr("Its worktree is on main or master, detached, or in the middle of a merge or rebase.")
    }
    return ""
}

function reviewKind(id) {
    switch (id) {
    case "diff-review":
        return qsTr("Diff review")
    case "security-review":
        return qsTr("Security review")
    case "second-opinion":
        return qsTr("Second opinion")
    }
    return id
}
