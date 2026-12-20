#pragma once

#include "commandflow.h"

#include <QByteArray>
#include <QObject>
#include <QProcess>
#include <QString>
#include <QList>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>

class Backend : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString summary READ summary NOTIFY boardChanged)
    Q_PROPERTY(QString error READ error NOTIFY boardChanged)
    Q_PROPERTY(QString detail READ detail NOTIFY boardChanged)
    Q_PROPERTY(QString boardWindow READ boardWindow WRITE setBoardWindow NOTIFY boardChanged)
    Q_PROPERTY(QStringList boardWindows READ boardWindows CONSTANT)
    Q_PROPERTY(QVariantList providers READ providers NOTIFY boardChanged)
    Q_PROPERTY(QVariantMap preference READ preference NOTIFY boardChanged)
    Q_PROPERTY(QString preferenceError READ preferenceError NOTIFY boardChanged)
    Q_PROPERTY(QString page READ page WRITE setPage NOTIFY pageChanged)
    Q_PROPERTY(QString usageMetric READ usageMetric WRITE setUsageMetric NOTIFY usageChanged)
    Q_PROPERTY(QString usageRange READ usageRange WRITE setUsageRange NOTIFY usageChanged)
    Q_PROPERTY(QString usageProvider READ usageProvider WRITE setUsageProvider NOTIFY usageChanged)
    Q_PROPERTY(QVariantMap usage READ usage NOTIFY usageChanged)
    Q_PROPERTY(QString usageError READ usageError NOTIFY usageChanged)
    Q_PROPERTY(QString usageDetail READ usageDetail NOTIFY usageChanged)
    Q_PROPERTY(QVariantList usageProviderChoices READ usageProviderChoices NOTIFY usageChanged)
    Q_PROPERTY(QStringList usageRanges READ usageRanges CONSTANT)
    Q_PROPERTY(QString sessionsRange READ sessionsRange WRITE setSessionsRange NOTIFY sessionsChanged)
    // Empty means every provider or status. The string forms read "all" then, and take one id or a comma list.
    Q_PROPERTY(QStringList sessionsProviders READ sessionsProviders WRITE setSessionsProviders NOTIFY sessionsChanged)
    Q_PROPERTY(QStringList sessionsStatuses READ sessionsStatuses WRITE setSessionsStatuses NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsProvider READ sessionsProvider WRITE setSessionsProvider NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsStatus READ sessionsStatus WRITE setSessionsStatus NOTIFY sessionsChanged)
    Q_PROPERTY(QVariantMap sessions READ sessions NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsError READ sessionsError NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsDetail READ sessionsDetail NOTIFY sessionsChanged)
    Q_PROPERTY(QVariantList sessionsProviderChoices READ sessionsProviderChoices NOTIFY sessionsChanged)
    Q_PROPERTY(QVariantList sessionsStatusChoices READ sessionsStatusChoices NOTIFY sessionsChanged)
    Q_PROPERTY(QStringList sessionsRanges READ sessionsRanges CONSTANT)
    Q_PROPERTY(QString selectedSessionId READ selectedSessionId NOTIFY sessionDetailChanged)
    Q_PROPERTY(QVariantMap sessionDetail READ sessionDetail NOTIFY sessionDetailChanged)
    Q_PROPERTY(QString sessionDetailError READ sessionDetailError NOTIFY sessionDetailChanged)
    Q_PROPERTY(QString sessionDetailDetail READ sessionDetailDetail NOTIFY sessionDetailChanged)
    Q_PROPERTY(QString mapWindow READ mapWindow WRITE setMapWindow NOTIFY mapChanged)
    Q_PROPERTY(QStringList mapWindows READ mapWindows CONSTANT)
    Q_PROPERTY(QVariantMap fleet READ fleet NOTIFY fleetChanged)
    Q_PROPERTY(QString fleetError READ fleetError NOTIFY fleetChanged)
    Q_PROPERTY(QString fleetDetail READ fleetDetail NOTIFY fleetChanged)
    Q_PROPERTY(QVariantMap replay READ replay NOTIFY replayChanged)
    Q_PROPERTY(QString replayError READ replayError NOTIFY replayChanged)
    Q_PROPERTY(QString replayDetail READ replayDetail NOTIFY replayChanged)
    Q_PROPERTY(QString replayIncident READ replayIncident WRITE setReplayIncident NOTIFY replayChanged)
    Q_PROPERTY(QVariantList replayIncidents READ replayIncidents NOTIFY replayChanged)
    Q_PROPERTY(int replayCount READ replayCount NOTIFY replayChanged)
    Q_PROPERTY(int replayCursor READ replayCursor NOTIFY replayChanged)
    // idle, loading, ready, dispatching, started or failed. One task starts at a time.
    Q_PROPERTY(QString taskPhase READ taskPhase NOTIFY taskChanged)
    Q_PROPERTY(QVariantList taskProjects READ taskProjects NOTIFY taskChanged)
    Q_PROPERTY(QVariantMap taskTargets READ taskTargets NOTIFY taskChanged)
    Q_PROPERTY(QString taskProblem READ taskProblem NOTIFY taskChanged)
    Q_PROPERTY(QString taskDetail READ taskDetail NOTIFY taskChanged)
    Q_PROPERTY(QVariantMap taskThread READ taskThread NOTIFY taskChanged)
    Q_PROPERTY(CommandFlow *handoff READ handoff CONSTANT)
    Q_PROPERTY(CommandFlow *review READ review CONSTANT)
    Q_PROPERTY(QString iconAssetsDir READ iconAssetsDir CONSTANT)

public:
    explicit Backend(QObject *parent = nullptr);
    ~Backend() override;

    QString summary() const { return m_summary; }
    QString error() const { return m_error; }
    QString detail() const { return m_detail; }
    QString boardWindow() const { return m_boardWindow; }
    QStringList boardWindows() const { return {QStringLiteral("15m"), QStringLiteral("1h"), QStringLiteral("1d")}; }
    QVariantList providers() const { return m_providers; }
    QVariantMap preference() const { return m_preference; }
    QString preferenceError() const { return m_preferenceError; }
    QString page() const { return m_page; }
    QString usageMetric() const { return m_usageMetric; }
    QString usageRange() const { return m_usageRange; }
    QString usageProvider() const { return m_usageProvider; }
    QVariantMap usage() const { return m_usage; }
    QString usageError() const { return m_usageError; }
    QString usageDetail() const { return m_usageDetail; }
    QVariantList usageProviderChoices() const { return m_usageProviderChoices; }
    QStringList usageRanges() const { return {"24h", "7d", "30d", "90d"}; }
    QString sessionsRange() const { return m_sessionsRange; }
    QStringList sessionsProviders() const { return m_sessionsProviders; }
    QStringList sessionsStatuses() const { return m_sessionsStatuses; }
    QString sessionsProvider() const;
    QString sessionsStatus() const;
    QVariantMap sessions() const { return m_sessions; }
    QString sessionsError() const { return m_sessionsError; }
    QString sessionsDetail() const { return m_sessionsDetail; }
    QVariantList sessionsProviderChoices() const { return m_sessionsProviderChoices; }
    QVariantList sessionsStatusChoices() const { return m_sessionsStatusChoices; }
    QStringList sessionsRanges() const { return {"24h", "7d", "30d", "90d"}; }
    QString selectedSessionId() const { return m_selectedSessionId; }
    QVariantMap sessionDetail() const { return m_sessionDetail; }
    QString sessionDetailError() const { return m_sessionDetailError; }
    QString sessionDetailDetail() const { return m_sessionDetailDetail; }
    QString mapWindow() const { return m_mapWindow; }
    QStringList mapWindows() const { return {QStringLiteral("15m"), QStringLiteral("1h"), QStringLiteral("1d")}; }
    QVariantMap fleet() const { return m_fleet; }
    QString fleetError() const { return m_fleetError; }
    QString fleetDetail() const { return m_fleetDetail; }
    QVariantMap replay() const { return m_replay; }
    QString replayError() const { return m_replayError; }
    QString replayDetail() const { return m_replayDetail; }
    QString replayIncident() const { return m_replayIncident; }
    QVariantList replayIncidents() const { return m_replayIncidents; }
    int replayCount() const { return m_replayCount; }
    int replayCursor() const { return m_replayCursor; }
    QString taskPhase() const { return m_taskPhase; }
    QVariantList taskProjects() const { return m_taskProjects; }
    QVariantMap taskTargets() const { return m_taskTargets; }
    QString taskProblem() const { return m_taskProblem; }
    QString taskDetail() const { return m_taskDetail; }
    QVariantMap taskThread() const { return m_taskThread; }
    CommandFlow *handoff() { return &m_handoff; }
    CommandFlow *review() { return &m_review; }
    QString iconAssetsDir() const;

    void setPage(const QString &page);
    void setBoardWindow(const QString &window);
    void setUsageMetric(const QString &metric);
    void setUsageRange(const QString &range);
    void setUsageProvider(const QString &provider);
    void setSessionsRange(const QString &range);
    void setSessionsProviders(const QStringList &providers);
    void setSessionsStatuses(const QStringList &statuses);
    void setSessionsProvider(const QString &provider);
    void setSessionsStatus(const QString &status);
    void setMapWindow(const QString &window);
    void setReplayIncident(const QString &name);

    Q_INVOKABLE void primaryAction();
    Q_INVOKABLE void reload();
    Q_INVOKABLE void switchProvider(const QString &from, const QString &to, const QString &reason);
    Q_INVOKABLE void clearPreference();
    Q_INVOKABLE void reloadUsage();
    Q_INVOKABLE void reloadSessions();
    Q_INVOKABLE void reloadSessionDetail();
    // Toggles one id in a multi-select filter. The "all" id clears it.
    Q_INVOKABLE void toggleSessionsProvider(const QString &id);
    Q_INVOKABLE void toggleSessionsStatus(const QString &id);
    Q_INVOKABLE void openSession(const QString &id);
    Q_INVOKABLE void openSessionFromUsage(const QString &id, const QString &range, const QString &provider);
    Q_INVOKABLE void closeSession();
    Q_INVOKABLE void reloadFleet();
    Q_INVOKABLE void reloadReplay();
    Q_INVOKABLE void setReplayCursor(int cursor);
    Q_INVOKABLE bool canStartTask(const QString &provider) const;
    Q_INVOKABLE void loadTaskProjects();
    Q_INVOKABLE void startTask(const QString &provider, const QString &project, const QString &prompt);
    Q_INVOKABLE void copyTaskThreadId() const;
    // Both refuse anything the last read of their choices did not offer.
    Q_INVOKABLE void startHandoff(const QString &thread, const QString &provider, const QString &next);
    Q_INVOKABLE void startReview(const QString &provider, const QString &kind, const QString &path, const QString &question);
    Q_INVOKABLE void applyTaskProjects(const QByteArray &json);
    Q_INVOKABLE void applyTaskThread(const QByteArray &json);
    Q_INVOKABLE void applyStatus(const QByteArray &json);
    Q_INVOKABLE void applyUsage(const QByteArray &json);
    Q_INVOKABLE void applySessions(const QByteArray &json);
    Q_INVOKABLE void applySessionDetail(const QByteArray &json);
    Q_INVOKABLE void applyFleet(const QByteArray &json);
    Q_INVOKABLE void applyReplay(const QByteArray &json);
    Q_INVOKABLE QStringList iconCandidates(const QString &iconId, bool lightSurface) const;
    Q_INVOKABLE QString providerLabel(const QString &provider) const;
    Q_INVOKABLE QString sessionStatusLabel(const QString &status) const;

signals:
    void boardChanged();
    void pageChanged();
    void usageChanged();
    void sessionsChanged();
    void sessionDetailChanged();
    void mapChanged();
    void fleetChanged();
    void replayChanged();
    void taskChanged();

private:
    void fail(const QString &error, const QString &detail);
    bool statusReadSuperseded() const;
    void finishStatusRead();
    void startSwitchCommand(const QStringList &args);
    void runQueuedSwitch();
    void failUsage(const QString &error, const QString &detail);
    void failSessions(const QString &error, const QString &detail);
    void failSessionDetail(const QString &error, const QString &detail);
    void failFleet(const QString &error, const QString &detail);
    void failReplay(const QString &error, const QString &detail);
    void failTaskProjects(const QString &detail);
    void failTask(const QString &detail);
    void refreshUsageProviderChoices();
    void refreshSessionsChoices();

    QProcess m_process;
    QProcess m_switchProcess;
    QProcess m_usageProcess;
    QProcess m_sessionsProcess;
    QProcess m_sessionDetailProcess;
    QProcess m_fleetProcess;
    QProcess m_replayProcess;
    QProcess m_taskProjectsProcess;
    QProcess m_taskProcess;
    bool m_failedToStart = false;
    bool m_reloadQueued = false;
    bool m_switchFailedToStart = false;
    QList<QStringList> m_switchQueue;
    bool m_usageFailedToStart = false;
    bool m_sessionsFailedToStart = false;
    bool m_sessionDetailFailedToStart = false;
    bool m_fleetFailedToStart = false;
    bool m_replayFailedToStart = false;
    int m_sessionsEpoch = 0;
    int m_sessionsRunningEpoch = 0;
    int m_sessionDetailEpoch = 0;
    int m_sessionDetailRunningEpoch = 0;
    int m_fleetEpoch = 0;
    int m_fleetRunningEpoch = 0;
    int m_replayEpoch = 0;
    int m_replayRunningEpoch = 0;
    QString m_program;
    CommandFlow m_handoff;
    CommandFlow m_review;
    QString m_summary;
    QString m_error;
    QString m_detail;
    QString m_boardWindow = QStringLiteral("15m");
    QString m_statusWindow = QStringLiteral("15m");
    QString m_cardsWindow = QStringLiteral("15m");
    QVariantList m_providers;
    QVariantMap m_preference;
    QString m_preferenceError;
    QString m_page = QStringLiteral("board");
    QString m_usageMetric = QStringLiteral("cost");
    QString m_usageRange = QStringLiteral("24h");
    QString m_usageProvider = QStringLiteral("all");
    QVariantMap m_usage;
    QString m_usageError;
    QString m_usageDetail;
    QVariantList m_usageProviderChoices;
    QString m_sessionsRange = QStringLiteral("24h");
    QStringList m_sessionsProviders;
    QStringList m_sessionsStatuses;
    QVariantMap m_sessions;
    QString m_sessionsError;
    QString m_sessionsDetail;
    QVariantList m_sessionsProviderChoices;
    QVariantList m_sessionsStatusChoices;
    QString m_selectedSessionId;
    QVariantMap m_sessionDetail;
    QString m_sessionDetailError;
    QString m_sessionDetailDetail;
    qint64 m_sessionsNowMs = 0;
    QString m_mapWindow = QStringLiteral("15m");
    QVariantMap m_fleet;
    QString m_fleetError;
    QString m_fleetDetail;
    QVariantMap m_replay;
    QString m_replayError;
    QString m_replayDetail;
    QString m_replayIncident;
    QVariantList m_replayIncidents;
    int m_replayCount = 0;
    int m_replayCursor = 0;
    int m_replayRequestedCursor = -1;
    QString m_taskPhase = QStringLiteral("idle");
    QVariantList m_taskProjects;
    QVariantMap m_taskTargets;
    QString m_taskProblem;
    QString m_taskDetail;
    QVariantMap m_taskThread;
};
