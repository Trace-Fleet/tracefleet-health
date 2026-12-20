#include "backend.h"

#include <QClipboard>
#include <QFileInfo>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QTimer>
#include <QVariantMap>
#include <algorithm>

namespace {
QString statusProgram() {
    const QString chosen = qEnvironmentVariable("FLEET_HEALTH_BIN");
    if (!chosen.isEmpty())
        return chosen;
    const QString installed = qEnvironmentVariable("HOME") + QStringLiteral("/.local/bin/tracefleet-health");
    if (QFileInfo(installed).isExecutable())
        return installed;
    return QStringLiteral("tracefleet-health");
}

QString assetsDir() {
    const QString chosen = qEnvironmentVariable("FLEET_HEALTH_ICON_ASSETS");
    if (!chosen.isEmpty())
        return chosen;
    return QStringLiteral("/usr/share/omarchy/shell/plugins/agents/assets");
}

QString iconIdForProvider(const QString &id) {
    if (id == QLatin1String("anthropic"))
        return QStringLiteral("claude");
    if (id == QLatin1String("openai"))
        return QStringLiteral("codex");
    if (id == QLatin1String("google"))
        return QStringLiteral("agy");
    if (id == QLatin1String("xai"))
        return QStringLiteral("grok");
    return id;
}

QString stateForPill(const QString &pill) {
    if (pill == QLatin1String("Normal"))
        return QStringLiteral("normal");
    if (pill == QLatin1String("Failing"))
        return QStringLiteral("failing");
    if (pill == QLatin1String("Still learning"))
        return QStringLiteral("learning");
    if (pill == QLatin1String("Idle"))
        return QStringLiteral("idle");
    if (pill == QLatin1String("Not reporting"))
        return QStringLiteral("notReporting");
    if (pill == QLatin1String("Slower than usual") || pill == QLatin1String("Degraded"))
        return QStringLiteral("slower");
    return QString();
}

QString severityText(const QJsonValue &value) {
    const QString level = jsonText(value);
    return level == QLatin1String("warning") || level == QLatin1String("urgent") ? level : QString();
}

QVariantMap headroomFrom(const QJsonValue &value) {
    const QJsonObject object = value.toObject();
    const QString level = jsonText(object.value("level"));
    if (level.isEmpty())
        return {};
    const QJsonObject quota = object.value("quota").toObject();
    return {{"level", level},
            {"window", jsonText(quota.value("window"))},
            {"leftPercent", quota.value("leftPercent").toInt()},
            {"stale", quota.value("stale").toBool()}};
}

QVariantMap recommendFrom(const QJsonValue &value) {
    const QJsonObject object = value.toObject();
    const QString id = jsonText(object.value("id"));
    const QString name = jsonText(object.value("name"));
    if (id.isEmpty() || name.isEmpty())
        return {};
    return {{"id", id},
            {"name", name},
            {"headroom", headroomFrom(object.value("headroom"))},
            {"reason", jsonText(object.value("reason"))}};
}

// The T3 provider instance behind each card, so a reply can't name another one.
QString taskInstance(const QString &provider) {
    if (provider == QLatin1String("anthropic"))
        return QStringLiteral("claudeAgent");
    if (provider == QLatin1String("openai"))
        return QStringLiteral("codex");
    if (provider == QLatin1String("google"))
        return QStringLiteral("antigravity");
    if (provider == QLatin1String("xai"))
        return QStringLiteral("cursor");
    return {};
}

// The entry of a list of maps whose `key` is `value`, or an empty map.
QVariantMap entryWith(const QVariant &list, const QString &key, const QString &value) {
    for (const QVariant &entry : list.toList())
        if (!value.isEmpty() && entry.toMap().value(key).toString() == value)
            return entry.toMap();
    return {};
}

// Ids from one value or a comma list, in any number of entries. Blanks and
// repeats drop out, and "all" anywhere means no filter, so the result is empty.
QStringList selectionIds(const QStringList &values) {
    QStringList ids;
    for (const QString &value : values) {
        for (const QString &part : value.split(QLatin1Char(','), Qt::SkipEmptyParts)) {
            const QString id = part.trimmed();
            if (!id.isEmpty() && !ids.contains(id))
                ids << id;
        }
    }
    if (ids.contains(QLatin1String("all")))
        return {};
    ids.sort();
    return ids;
}

const QStringList &sessionStatusIds() {
    static const QStringList statuses{QStringLiteral("running"), QStringLiteral("stuck"),
                                      QStringLiteral("finished"), QStringLiteral("failed")};
    return statuses;
}

// The text a single-value caller reads: "all", or the ids joined by commas.
QString selectionText(const QStringList &ids) {
    return ids.isEmpty() ? QStringLiteral("all") : ids.join(QLatin1Char(','));
}
}

Backend::Backend(QObject *parent)
    : QObject(parent), m_program(statusProgram()),
      m_handoff(m_program, QStringLiteral("t3-threads"), QStringLiteral("threadsFailed"), QStringLiteral("threadId"), CommandFlow::OnClose::Finish),
      m_review(m_program, QStringLiteral("delegate-targets"), QStringLiteral("targetsFailed"), QStringLiteral("outputPath"), CommandFlow::OnClose::Stop) {
    refreshUsageProviderChoices();
    refreshSessionsChoices();

    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        m_failedToStart = true;
        if (statusReadSuperseded())
            return;
        fail(tr("Could not read provider health."), m_process.errorString());
    });
    connect(&m_process, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_failedToStart) {
            m_failedToStart = false;
            finishStatusRead();
            return;
        }
        const QByteArray out = m_process.readAllStandardOutput();
        const QByteArray err = m_process.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            if (!statusReadSuperseded())
                fail(tr("Could not read provider health."), QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            finishStatusRead();
            return;
        }
        applyStatus(out);
        finishStatusRead();
    });

    connect(&m_switchProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        m_switchFailedToStart = true;
        m_preferenceError = tr("Could not switch provider.");
        emit boardChanged();
        QTimer::singleShot(0, this, [this] { runQueuedSwitch(); });
    });
    connect(&m_switchProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_switchFailedToStart) {
            m_switchFailedToStart = false;
            runQueuedSwitch();
            return;
        }
        const QByteArray err = m_switchProcess.readAllStandardError();
        const QByteArray out = m_switchProcess.readAllStandardOutput();
        if (status != QProcess::NormalExit || code != 0) {
            m_preferenceError = QString::fromUtf8(err.isEmpty() ? out : err).trimmed();
            if (m_preferenceError.isEmpty())
                m_preferenceError = tr("Could not switch provider.");
            emit boardChanged();
            runQueuedSwitch();
            return;
        }
        m_preferenceError.clear();
        reload();
        emit boardChanged();
        runQueuedSwitch();
    });

    connect(&m_usageProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        m_usageFailedToStart = true;
        failUsage(tr("Could not read usage."), m_usageProcess.errorString());
    });
    connect(&m_usageProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_usageFailedToStart) {
            m_usageFailedToStart = false;
            return;
        }
        const QByteArray out = m_usageProcess.readAllStandardOutput();
        const QByteArray err = m_usageProcess.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            failUsage(tr("Could not read usage."), QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            return;
        }
        applyUsage(out);
    });

    connect(&m_sessionsProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        if (m_sessionsRunningEpoch != m_sessionsEpoch)
            return;
        m_sessionsFailedToStart = true;
        failSessions(tr("Could not read sessions."), m_sessionsProcess.errorString());
    });
    connect(&m_sessionsProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_sessionsRunningEpoch != m_sessionsEpoch)
            return;
        if (m_sessionsFailedToStart) {
            m_sessionsFailedToStart = false;
            return;
        }
        const QByteArray out = m_sessionsProcess.readAllStandardOutput();
        const QByteArray err = m_sessionsProcess.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            failSessions(tr("Could not read sessions."), QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            return;
        }
        applySessions(out);
    });

    connect(&m_sessionDetailProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        if (m_sessionDetailRunningEpoch != m_sessionDetailEpoch)
            return;
        m_sessionDetailFailedToStart = true;
        failSessionDetail(tr("Could not read the session."), m_sessionDetailProcess.errorString());
    });
    connect(&m_sessionDetailProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_sessionDetailRunningEpoch != m_sessionDetailEpoch)
            return;
        if (m_sessionDetailFailedToStart) {
            m_sessionDetailFailedToStart = false;
            return;
        }
        const QByteArray out = m_sessionDetailProcess.readAllStandardOutput();
        const QByteArray err = m_sessionDetailProcess.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            failSessionDetail(tr("Could not read the session."),
                              QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            return;
        }
        applySessionDetail(out);
    });

    connect(&m_fleetProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        if (m_fleetRunningEpoch != m_fleetEpoch)
            return;
        m_fleetFailedToStart = true;
        failFleet(tr("Could not read the fleet."), m_fleetProcess.errorString());
    });
    connect(&m_fleetProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_fleetRunningEpoch != m_fleetEpoch)
            return;
        if (m_fleetFailedToStart) {
            m_fleetFailedToStart = false;
            return;
        }
        const QByteArray out = m_fleetProcess.readAllStandardOutput();
        const QByteArray err = m_fleetProcess.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            failFleet(tr("Could not read the fleet."), QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            return;
        }
        applyFleet(out);
    });

    connect(&m_replayProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        if (m_replayRunningEpoch != m_replayEpoch)
            return;
        m_replayFailedToStart = true;
        failReplay(tr("Could not replay the fleet."), m_replayProcess.errorString());
    });
    connect(&m_replayProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_replayRunningEpoch != m_replayEpoch)
            return;
        if (m_replayFailedToStart) {
            m_replayFailedToStart = false;
            return;
        }
        const QByteArray out = m_replayProcess.readAllStandardOutput();
        const QByteArray err = m_replayProcess.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            failReplay(tr("Could not replay the fleet."), QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            return;
        }
        applyReplay(out);
    });

    connect(&m_taskProjectsProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            failTaskProjects(m_taskProjectsProcess.errorString());
    });
    connect(&m_taskProjectsProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (status == QProcess::NormalExit && code == 0)
            applyTaskProjects(m_taskProjectsProcess.readAllStandardOutput());
        else
            failTaskProjects(processDetail(m_taskProjectsProcess));
    });

    connect(&m_taskProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            failTask(m_taskProcess.errorString());
    });
    connect(&m_taskProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (status == QProcess::NormalExit && code == 0)
            applyTaskThread(m_taskProcess.readAllStandardOutput());
        else
            failTask(processDetail(m_taskProcess));
    });
}

Backend::~Backend() {
    m_process.disconnect();
    m_switchProcess.disconnect();
    m_usageProcess.disconnect();
    m_sessionsProcess.disconnect();
    m_sessionDetailProcess.disconnect();
    m_fleetProcess.disconnect();
    m_replayProcess.disconnect();
    m_taskProjectsProcess.disconnect();
    m_taskProcess.disconnect();
    if (m_taskProjectsProcess.state() != QProcess::NotRunning) {
        m_taskProjectsProcess.kill();
        m_taskProjectsProcess.waitForFinished(1000);
    }
    if (m_taskProcess.state() != QProcess::NotRunning) {
        m_taskProcess.kill();
        m_taskProcess.waitForFinished(1000);
    }
    if (m_fleetProcess.state() != QProcess::NotRunning) {
        m_fleetProcess.kill();
        m_fleetProcess.waitForFinished(1000);
    }
    if (m_replayProcess.state() != QProcess::NotRunning) {
        m_replayProcess.kill();
        m_replayProcess.waitForFinished(1000);
    }
    if (m_process.state() != QProcess::NotRunning) {
        m_process.kill();
        m_process.waitForFinished(1000);
    }
    if (m_switchProcess.state() != QProcess::NotRunning) {
        m_switchProcess.kill();
        m_switchProcess.waitForFinished(1000);
    }
    if (m_usageProcess.state() != QProcess::NotRunning) {
        m_usageProcess.kill();
        m_usageProcess.waitForFinished(1000);
    }
    if (m_sessionsProcess.state() != QProcess::NotRunning) {
        m_sessionsProcess.kill();
        m_sessionsProcess.waitForFinished(1000);
    }
    if (m_sessionDetailProcess.state() != QProcess::NotRunning) {
        m_sessionDetailProcess.kill();
        m_sessionDetailProcess.waitForFinished(1000);
    }
}

QString Backend::iconAssetsDir() const {
    return assetsDir();
}

void Backend::setBoardWindow(const QString &window) {
    if (!boardWindows().contains(window) || m_boardWindow == window)
        return;
    m_boardWindow = window;
    emit boardChanged();
    reload();
}

void Backend::setPage(const QString &page) {
    QString next = QStringLiteral("board");
    if (page == QLatin1String("usage"))
        next = QStringLiteral("usage");
    else if (page == QLatin1String("sessions"))
        next = QStringLiteral("sessions");
    else if (page == QLatin1String("fleet"))
        next = QStringLiteral("fleet");
    else if (page == QLatin1String("replay"))
        next = QStringLiteral("replay");
    if (m_page == next)
        return;
    if (m_page == QLatin1String("sessions") && next != QLatin1String("sessions"))
        closeSession();
    m_page = next;
    emit pageChanged();
}

void Backend::setUsageMetric(const QString &metric) {
    QString next = QStringLiteral("cost");
    if (metric == QLatin1String("tokens"))
        next = QStringLiteral("tokens");
    else if (metric == QLatin1String("limits"))
        next = QStringLiteral("limits");
    if (m_usageMetric == next)
        return;
    m_usageMetric = next;
    emit usageChanged();
}

void Backend::setUsageRange(const QString &range) {
    if (!usageRanges().contains(range) || m_usageRange == range)
        return;
    m_usageRange = range;
    emit usageChanged();
    reloadUsage();
}

void Backend::setUsageProvider(const QString &provider) {
    if (provider.isEmpty() || m_usageProvider == provider)
        return;
    m_usageProvider = provider;
    emit usageChanged();
    reloadUsage();
}

void Backend::setSessionsRange(const QString &range) {
    if (!sessionsRanges().contains(range) || m_sessionsRange == range)
        return;
    m_sessionsRange = range;
    emit sessionsChanged();
    reloadSessions();
    if (!m_selectedSessionId.isEmpty())
        reloadSessionDetail();
}

QString Backend::sessionsProvider() const {
    return selectionText(m_sessionsProviders);
}

QString Backend::sessionsStatus() const {
    return selectionText(m_sessionsStatuses);
}

void Backend::setSessionsProviders(const QStringList &providers) {
    const QStringList next = selectionIds(providers);
    if (next == m_sessionsProviders)
        return;
    m_sessionsProviders = next;
    emit sessionsChanged();
    reloadSessions();
    if (!m_selectedSessionId.isEmpty())
        reloadSessionDetail();
}

void Backend::setSessionsStatuses(const QStringList &statuses) {
    // An unknown status changes nothing. Dropping it would widen the filter to all.
    const QStringList ids = selectionIds(statuses);
    for (const QString &id : ids) {
        if (!sessionStatusIds().contains(id))
            return;
    }
    QStringList next;
    for (const QString &status : sessionStatusIds()) {
        if (ids.contains(status))
            next << status;
    }
    if (next == m_sessionsStatuses)
        return;
    m_sessionsStatuses = next;
    emit sessionsChanged();
    reloadSessions();
}

void Backend::setSessionsProvider(const QString &provider) {
    setSessionsProviders({provider});
}

void Backend::setSessionsStatus(const QString &status) {
    setSessionsStatuses({status});
}

void Backend::toggleSessionsProvider(const QString &id) {
    QStringList next = m_sessionsProviders;
    if (id == QLatin1String("all"))
        next.clear();
    else if (next.contains(id))
        next.removeAll(id);
    else
        next << id;
    setSessionsProviders(next);
}

void Backend::toggleSessionsStatus(const QString &id) {
    QStringList next = m_sessionsStatuses;
    if (id == QLatin1String("all"))
        next.clear();
    else if (next.contains(id))
        next.removeAll(id);
    else
        next << id;
    setSessionsStatuses(next);
}

void Backend::primaryAction() {
    if (m_page == QLatin1String("usage"))
        reloadUsage();
    else if (m_page == QLatin1String("sessions")) {
        if (!m_selectedSessionId.isEmpty())
            reloadSessionDetail();
        else
            reloadSessions();
    } else if (m_page == QLatin1String("fleet"))
        reloadFleet();
    else if (m_page == QLatin1String("replay"))
        reloadReplay();
    else
        reload();
}

bool Backend::statusReadSuperseded() const {
    return m_reloadQueued || m_statusWindow != m_boardWindow;
}

void Backend::finishStatusRead() {
    if (!m_reloadQueued)
        return;
    m_reloadQueued = false;
    reload();
}

void Backend::reload() {
    if (m_process.state() != QProcess::NotRunning) {
        m_reloadQueued = true;
        return;
    }
    m_failedToStart = false;
    m_statusWindow = m_boardWindow;
    m_process.start(m_program, {"status", "--window", m_statusWindow});
}

void Backend::startSwitchCommand(const QStringList &args) {
    if (m_switchProcess.state() != QProcess::NotRunning) {
        m_switchQueue.append(args);
        return;
    }
    m_switchFailedToStart = false;
    m_preferenceError.clear();
    m_switchProcess.start(m_program, args);
}

void Backend::runQueuedSwitch() {
    if (m_switchQueue.isEmpty() || m_switchProcess.state() != QProcess::NotRunning)
        return;
    const QStringList args = m_switchQueue.takeFirst();
    startSwitchCommand(args);
}

void Backend::switchProvider(const QString &from, const QString &to, const QString &reason) {
    if (to.isEmpty())
        return;
    QStringList args{"switch", "--to", to, "--source", "fleet-health-app"};
    if (!from.isEmpty())
        args << "--from" << from;
    if (!reason.isEmpty())
        args << "--reason" << reason;
    args << "--window" << m_cardsWindow;
    startSwitchCommand(args);
}

void Backend::clearPreference() {
    startSwitchCommand({"switch", "--clear", "--source", "fleet-health-app"});
}

void Backend::reloadUsage() {
    if (m_usageProcess.state() != QProcess::NotRunning)
        return;
    m_usageFailedToStart = false;
    QStringList args{"usage", "--range", m_usageRange};
    if (m_usageProvider != QLatin1String("all"))
        args << "--provider" << m_usageProvider;
    m_usageProcess.start(m_program, args);
}

void Backend::reloadSessions() {
    const int epoch = ++m_sessionsEpoch;
    if (m_sessionsProcess.state() != QProcess::NotRunning) {
        m_sessionsProcess.kill();
        m_sessionsProcess.waitForFinished(1000);
    }
    if (epoch != m_sessionsEpoch)
        return;
    m_sessionsFailedToStart = false;
    m_sessionsRunningEpoch = epoch;
    QStringList args{"sessions", "--range", m_sessionsRange};
    if (!m_sessionsProviders.isEmpty())
        args << "--provider" << m_sessionsProviders.join(QLatin1Char(','));
    if (!m_sessionsStatuses.isEmpty())
        args << "--status" << m_sessionsStatuses.join(QLatin1Char(','));
    m_sessionsProcess.start(m_program, args);
}

void Backend::reloadSessionDetail() {
    if (m_selectedSessionId.isEmpty())
        return;
    const int epoch = ++m_sessionDetailEpoch;
    if (m_sessionDetailProcess.state() != QProcess::NotRunning) {
        m_sessionDetailProcess.kill();
        m_sessionDetailProcess.waitForFinished(1000);
    }
    if (epoch != m_sessionDetailEpoch)
        return;
    m_sessionDetailFailedToStart = false;
    m_sessionDetailRunningEpoch = epoch;
    QStringList args{"sessions", "--range", m_sessionsRange, "--id", m_selectedSessionId};
    if (!m_sessionsProviders.isEmpty())
        args << "--provider" << m_sessionsProviders.join(QLatin1Char(','));
    if (m_sessionsNowMs > 0)
        args << "--now-ms" << QString::number(m_sessionsNowMs);
    m_sessionDetailProcess.start(m_program, args);
}

void Backend::openSession(const QString &id) {
    if (id.isEmpty())
        return;
    if (m_selectedSessionId == id && !m_sessionDetail.isEmpty() && m_sessionDetailError.isEmpty())
        return;
    m_selectedSessionId = id;
    m_sessionDetail.clear();
    m_sessionDetailError.clear();
    m_sessionDetailDetail.clear();
    emit sessionDetailChanged();
    reloadSessionDetail();
}

void Backend::openSessionFromUsage(const QString &id, const QString &range, const QString &provider) {
    if (id.isEmpty() || !sessionsRanges().contains(range) || provider.isEmpty())
        return;
    closeSession();
    m_sessionsNowMs = 0;
    const bool movedPage = m_page != QLatin1String("sessions");
    m_page = QStringLiteral("sessions");
    m_sessionsRange = range;
    // The Usage bar names one provider, or "all"; a jump always shows every status.
    m_sessionsProviders = selectionIds({provider});
    m_sessionsStatuses.clear();
    emit sessionsChanged();
    if (movedPage)
        emit pageChanged();
    reloadSessions();
    openSession(id);
}

void Backend::closeSession() {
    if (m_selectedSessionId.isEmpty() && m_sessionDetail.isEmpty() && m_sessionDetailError.isEmpty())
        return;
    ++m_sessionDetailEpoch;
    if (m_sessionDetailProcess.state() != QProcess::NotRunning) {
        m_sessionDetailProcess.kill();
        m_sessionDetailProcess.waitForFinished(1000);
    }
    m_selectedSessionId.clear();
    m_sessionDetail.clear();
    m_sessionDetailError.clear();
    m_sessionDetailDetail.clear();
    emit sessionDetailChanged();
}

void Backend::fail(const QString &error, const QString &detail) {
    m_error = error;
    m_detail = detail;
    m_summary.clear();
    m_providers.clear();
    m_preference.clear();
    m_cardsWindow = m_boardWindow;
    emit boardChanged();
}

void Backend::failUsage(const QString &error, const QString &detail) {
    m_usageError = error;
    m_usageDetail = detail;
    m_usage.clear();
    emit usageChanged();
}

void Backend::failSessions(const QString &error, const QString &detail) {
    m_sessionsError = error;
    m_sessionsDetail = detail;
    m_sessions.clear();
    m_sessionsNowMs = 0;
    emit sessionsChanged();
}

void Backend::failSessionDetail(const QString &error, const QString &detail) {
    m_sessionDetailError = error;
    m_sessionDetailDetail = detail;
    m_sessionDetail.clear();
    emit sessionDetailChanged();
}

void Backend::refreshUsageProviderChoices() {
    m_usageProviderChoices = QVariantList{
        QVariantMap{{"id", "all"}, {"label", tr("All providers")}},
        QVariantMap{{"id", "anthropic"}, {"label", providerLabel("anthropic")}},
        QVariantMap{{"id", "xai"}, {"label", providerLabel("xai")}},
        QVariantMap{{"id", "openai"}, {"label", providerLabel("openai")}},
        QVariantMap{{"id", "google"}, {"label", providerLabel("google")}},
    };
}

void Backend::refreshSessionsChoices() {
    m_sessionsProviderChoices = QVariantList{
        QVariantMap{{"id", "all"}, {"label", tr("All providers")}},
        QVariantMap{{"id", "anthropic"}, {"label", providerLabel("anthropic")}},
        QVariantMap{{"id", "xai"}, {"label", providerLabel("xai")}},
        QVariantMap{{"id", "openai"}, {"label", providerLabel("openai")}},
        QVariantMap{{"id", "google"}, {"label", providerLabel("google")}},
    };
    m_sessionsStatusChoices = QVariantList{
        QVariantMap{{"id", "all"}, {"label", tr("All statuses")}},
        QVariantMap{{"id", "running"}, {"label", sessionStatusLabel("running")}},
        QVariantMap{{"id", "stuck"}, {"label", sessionStatusLabel("stuck")}},
        QVariantMap{{"id", "finished"}, {"label", sessionStatusLabel("finished")}},
        QVariantMap{{"id", "failed"}, {"label", sessionStatusLabel("failed")}},
    };
}

QString Backend::providerLabel(const QString &provider) const {
    if (provider == QLatin1String("anthropic"))
        return QStringLiteral("Claude");
    if (provider == QLatin1String("xai"))
        return QStringLiteral("Grok");
    if (provider == QLatin1String("openai"))
        return QStringLiteral("Codex");
    if (provider == QLatin1String("google"))
        return QStringLiteral("Gemini");
    if (provider == QLatin1String("grokbot"))
        return QStringLiteral("Grok Bot");
    if (provider == QLatin1String("local"))
        return QStringLiteral("Local");
    return provider;
}

QString Backend::sessionStatusLabel(const QString &status) const {
    if (status == QLatin1String("running"))
        return tr("Running");
    if (status == QLatin1String("stuck"))
        return tr("Stuck");
    if (status == QLatin1String("finished"))
        return tr("Finished");
    if (status == QLatin1String("failed"))
        return tr("Failed");
    return status;
}

QStringList Backend::iconCandidates(const QString &iconId, bool lightSurface) const {
    if (iconId.isEmpty())
        return {};
    const QString dir = assetsDir();
    QStringList candidates;
    if (lightSurface) {
        const QString light = dir + "/" + iconId + "-light.svg";
        if (QFileInfo::exists(light))
            candidates << QUrl::fromLocalFile(light).toString();
    }
    const QString path = dir + "/" + iconId + ".svg";
    if (QFileInfo::exists(path))
        candidates << QUrl::fromLocalFile(path).toString();
    return candidates;
}

void Backend::applyStatus(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        fail(tr("The status was not JSON."), parseError.errorString());
        return;
    }
    const QString window = document.object().value(QStringLiteral("window")).toString();
    if (!window.isEmpty() && window != m_boardWindow)
        return;
    QVariantList providers;
    for (const QJsonValue &value : document.object().value("providers").toArray()) {
        if (!value.isObject())
            continue;
        const QJsonObject provider = value.toObject();
        const QString name = provider.value("name").toString();
        if (name.isEmpty())
            continue;
        QVariantList switchTo;
        for (const QJsonValue &target : provider.value("switchTo").toArray()) {
            if (!target.isObject())
                continue;
            const QJsonObject item = target.toObject();
            const QString id = item.value("id").toString();
            const QString targetName = item.value("name").toString();
            if (id.isEmpty() || targetName.isEmpty())
                continue;
            switchTo.append(QVariantMap{{"id", id}, {"name", targetName}});
        }
        const QString id = provider.value("id").toString();
        QString state = provider.value("state").toString();
        const QString pill = provider.value("pill").toString();
        if (state.isEmpty())
            state = stateForPill(pill);
        QString iconId = provider.value("iconId").toString();
        if (iconId.isEmpty())
            iconId = iconIdForProvider(id);
        QVariantMap metrics;
        if (provider.value("metrics").isObject()) {
            const QJsonObject object = provider.value("metrics").toObject();
            metrics.insert(QStringLiteral("present"), true);
            metrics.insert(QStringLiteral("calls"), object.value("calls").toInt(0));
            metrics.insert(QStringLiteral("errorRate"), jsonText(object.value("errorRate")));
            metrics.insert(QStringLiteral("median"), jsonText(object.value("median")));
            metrics.insert(QStringLiteral("slow"), jsonText(object.value("slow")));
            metrics.insert(QStringLiteral("lastSeen"), jsonText(object.value("lastSeen")));
            const QJsonObject levels = object.value("severity").toObject();
            metrics.insert(QStringLiteral("severity"),
                           QVariantMap{{"errorRate", severityText(levels.value("errorRate"))},
                                       {"slow", severityText(levels.value("slow"))}});
        }
        QString learningText;
        if (provider.value("learning").isObject())
            learningText = provider.value("learning").toObject().value("text").toString();
        providers.append(QVariantMap{{"id", id},
                                     {"name", name},
                                     {"iconId", iconId},
                                     {"maker", provider.value("maker").toString()},
                                     {"model", provider.value("model").toString()},
                                     {"state", state},
                                     {"pill", pill},
                                     {"sentence", provider.value("sentence").toString()},
                                     {"hint", provider.value("hint").toString()},
                                     {"status", provider.value("status").toString()},
                                     {"learningText", learningText},
                                     {"metrics", metrics},
                                     {"switchTo", switchTo},
                                     {"role", jsonText(provider.value("role"))},
                                     {"headroom", headroomFrom(provider.value("headroom"))},
                                     {"useNext", provider.value("useNext").toBool()},
                                     {"recommend", recommendFrom(provider.value("recommend"))}});
    }
    const QJsonValue preferenceValue = document.object().value("preference");
    QVariantMap preference;
    if (preferenceValue.isObject()) {
        const QJsonObject object = preferenceValue.toObject();
        if (object.value("version").toInt() == 1 && !object.value("provider").toString().isEmpty())
            preference = object.toVariantMap();
    }
    m_summary = document.object().value("summary").toString();
    m_providers = providers;
    m_preference = preference;
    m_cardsWindow = window.isEmpty() ? m_boardWindow : window;
    m_error.clear();
    m_detail.clear();
    emit boardChanged();
}

void Backend::applyUsage(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        failUsage(tr("The usage was not JSON."), parseError.errorString());
        return;
    }
    m_usage = document.object().toVariantMap();
    m_usageError.clear();
    m_usageDetail.clear();
    emit usageChanged();
}

void Backend::applySessions(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        failSessions(tr("The sessions were not JSON."), parseError.errorString());
        return;
    }
    m_sessions = document.object().toVariantMap();
    m_sessionsNowMs = document.object().value(QStringLiteral("nowMs")).toVariant().toLongLong();
    m_sessionsError.clear();
    m_sessionsDetail.clear();
    emit sessionsChanged();
}

void Backend::applySessionDetail(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        failSessionDetail(tr("The session was not JSON."), parseError.errorString());
        return;
    }
    const QVariantList sessions = document.object().value(QStringLiteral("sessions")).toArray().toVariantList();
    QVariantMap matched;
    for (const QVariant &entry : sessions) {
        const QVariantMap row = entry.toMap();
        if (row.value(QStringLiteral("id")).toString() == m_selectedSessionId) {
            matched = row;
            break;
        }
    }
    if (matched.isEmpty()) {
        failSessionDetail(tr("Session not found."), QString());
        return;
    }
    m_sessionDetail = matched;
    m_sessionDetailError.clear();
    m_sessionDetailDetail.clear();
    emit sessionDetailChanged();
}

void Backend::setMapWindow(const QString &window) {
    if (!mapWindows().contains(window) || m_mapWindow == window)
        return;
    m_mapWindow = window;
    emit mapChanged();
    if (m_page == QLatin1String("fleet"))
        reloadFleet();
    else if (m_page == QLatin1String("replay"))
        reloadReplay();
}

void Backend::setReplayIncident(const QString &name) {
    if (m_replayIncident == name)
        return;
    m_replayIncident = name;
    m_replayRequestedCursor = -1;
    emit replayChanged();
    reloadReplay();
}

void Backend::reloadFleet() {
    const int epoch = ++m_fleetEpoch;
    if (m_fleetProcess.state() != QProcess::NotRunning) {
        m_fleetProcess.kill();
        m_fleetProcess.waitForFinished(1000);
    }
    if (epoch != m_fleetEpoch)
        return;
    m_fleetFailedToStart = false;
    m_fleetRunningEpoch = epoch;
    m_fleetProcess.start(m_program, {"fleet", "--json", "--window", m_mapWindow});
}

void Backend::reloadReplay() {
    const int epoch = ++m_replayEpoch;
    if (m_replayProcess.state() != QProcess::NotRunning) {
        m_replayProcess.kill();
        m_replayProcess.waitForFinished(1000);
    }
    if (epoch != m_replayEpoch)
        return;
    m_replayFailedToStart = false;
    m_replayRunningEpoch = epoch;
    QStringList args{"replay", "--window", m_mapWindow};
    if (!m_replayIncident.isEmpty())
        args << "--incident" << m_replayIncident;
    if (m_replayRequestedCursor >= 0)
        args << "--cursor" << QString::number(m_replayRequestedCursor);
    m_replayProcess.start(m_program, args);
}

void Backend::setReplayCursor(int cursor) {
    const int requested = cursor < 0 ? 0 : cursor >= m_replayCount ? -1 : cursor;
    if (requested == m_replayRequestedCursor)
        return;
    m_replayRequestedCursor = requested;
    reloadReplay();
}

void Backend::applyFleet(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        failFleet(tr("The fleet was not JSON."), parseError.errorString());
        return;
    }
    m_fleet = document.object().toVariantMap();
    m_fleetError.clear();
    m_fleetDetail.clear();
    emit fleetChanged();
}

void Backend::applyReplay(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        failReplay(tr("The replay was not JSON."), parseError.errorString());
        return;
    }
    const QJsonObject object = document.object();
    m_replay = object.toVariantMap();
    m_replayCount = object.value(QStringLiteral("range")).toObject().value(QStringLiteral("count")).toInt();
    m_replayCursor = object.value(QStringLiteral("cursor")).toInt();
    m_replayIncidents = object.value(QStringLiteral("incidents")).toArray().toVariantList();
    m_replayError.clear();
    m_replayDetail.clear();
    emit replayChanged();
}

void Backend::failFleet(const QString &error, const QString &detail) {
    m_fleetError = error;
    m_fleetDetail = detail;
    m_fleet.clear();
    emit fleetChanged();
}

void Backend::failReplay(const QString &error, const QString &detail) {
    m_replayError = error;
    m_replayDetail = detail;
    m_replay.clear();
    m_replayCount = 0;
    m_replayCursor = 0;
    emit replayChanged();
}

bool Backend::canStartTask(const QString &provider) const {
    return !taskInstance(provider).isEmpty();
}

void Backend::loadTaskProjects() {
    if (m_taskPhase == QLatin1String("loading") || m_taskPhase == QLatin1String("dispatching"))
        return;
    m_taskPhase = QStringLiteral("loading");
    m_taskProblem.clear();
    m_taskDetail.clear();
    m_taskThread.clear();
    emit taskChanged();
    m_taskProjectsProcess.start(m_program, {"t3-projects", "--json"});
}

void Backend::startTask(const QString &provider, const QString &project, const QString &prompt) {
    if (m_taskPhase != QLatin1String("ready") && m_taskPhase != QLatin1String("failed"))
        return;
    const bool known = std::any_of(m_taskProjects.cbegin(), m_taskProjects.cend(), [&](const QVariant &entry) {
        return entry.toMap().value(QStringLiteral("id")).toString() == project;
    });
    if (!known || !m_taskTargets.contains(provider) || prompt.trimmed().isEmpty())
        return;
    m_taskPhase = QStringLiteral("dispatching");
    m_taskDetail.clear();
    emit taskChanged();
    m_taskProcess.start(m_program, {"t3-launch", "--provider", provider, "--project=" + project, "--json"});
    m_taskProcess.write(prompt.toUtf8());
    m_taskProcess.closeWriteChannel();
}

void Backend::startHandoff(const QString &thread, const QString &provider, const QString &next) {
    const QVariantMap choices = m_handoff.choices();
    const QVariantMap source = entryWith(choices.value("threads"), QStringLiteral("threadId"), thread);
    const QVariantMap target = choices.value("providers").toMap().value(provider).toMap();
    const QString instance = taskInstance(provider);
    if (!source.value("eligible").toBool() || instance.isEmpty() || target.value("instance").toString() != instance)
        return;
    m_handoff.run({"t3-handoff", "--thread=" + thread, "--provider", provider, "--next=-", "--json"}, next.toUtf8());
}

void Backend::startReview(const QString &provider, const QString &kind, const QString &path, const QString &question) {
    const QVariantMap choices = m_review.choices();
    const QVariantMap target = entryWith(choices.value("targets"), QStringLiteral("provider"), provider);
    if (!target.value("available").toBool() || !choices.value("kinds").toStringList().contains(kind)
        || entryWith(choices.value("worktrees"), QStringLiteral("path"), path).isEmpty())
        return;
    m_review.run({"delegate", "--provider", provider, "--kind", kind, "--path=" + path, "--prompt=-", "--json"},
                 question.toUtf8());
}

void Backend::copyTaskThreadId() const {
    QGuiApplication::clipboard()->setText(m_taskThread.value(QStringLiteral("threadId")).toString());
}

void Backend::applyTaskProjects(const QByteArray &json) {
    const QJsonDocument document = QJsonDocument::fromJson(json);
    if (!document.isObject()) {
        failTaskProjects(QString());
        return;
    }
    const QJsonObject object = document.object();
    m_taskProjects.clear();
    for (const QJsonValue &value : object.value("projects").toArray()) {
        const QJsonObject project = value.toObject();
        const QString id = jsonText(project.value("id"));
        const QString title = jsonText(project.value("title"));
        if (!id.isEmpty() && !title.isEmpty())
            m_taskProjects.append(QVariantMap{{"id", id}, {"title", title}, {"path", jsonText(project.value("path"))}});
    }
    m_taskTargets.clear();
    const QJsonObject targets = object.value("providers").toObject();
    for (auto it = targets.begin(); it != targets.end(); ++it) {
        const QJsonObject target = it.value().toObject();
        const QString instance = jsonText(target.value("instance"));
        const QString model = jsonText(target.value("model"));
        if (!instance.isEmpty() && instance == taskInstance(it.key()) && !model.isEmpty())
            m_taskTargets.insert(it.key(), QVariantMap{{"instance", instance}, {"model", model}});
    }
    m_taskProblem = jsonText(object.value("problem"));
    if (m_taskProblem.isEmpty() && m_taskProjects.isEmpty())
        m_taskProblem = QStringLiteral("noProjects");
    m_taskDetail.clear();
    m_taskPhase = QStringLiteral("ready");
    emit taskChanged();
}

void Backend::applyTaskThread(const QByteArray &json) {
    const QJsonObject object = QJsonDocument::fromJson(json).object();
    const QString threadId = jsonText(object.value("threadId"));
    if (threadId.isEmpty()) {
        failTask(tr("The answer had no thread ID. Check T3 before you try again."));
        return;
    }
    m_taskThread = {{"threadId", threadId}, {"url", localWebUrl(object.value("url"))}};
    m_taskProblem.clear();
    m_taskDetail.clear();
    m_taskPhase = QStringLiteral("started");
    emit taskChanged();
}

void Backend::failTaskProjects(const QString &detail) {
    m_taskProjects.clear();
    m_taskTargets.clear();
    m_taskProblem = QStringLiteral("failed");
    m_taskDetail = detail;
    m_taskPhase = QStringLiteral("ready");
    emit taskChanged();
}

void Backend::failTask(const QString &detail) {
    m_taskDetail = detail;
    m_taskPhase = QStringLiteral("failed");
    emit taskChanged();
}
