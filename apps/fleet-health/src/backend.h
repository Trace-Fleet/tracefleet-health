#pragma once

#include <QByteArray>
#include <QObject>
#include <QProcess>
#include <QString>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>

class Backend : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString summary READ summary NOTIFY boardChanged)
    Q_PROPERTY(QString error READ error NOTIFY boardChanged)
    Q_PROPERTY(QString detail READ detail NOTIFY boardChanged)
    Q_PROPERTY(QVariantList providers READ providers NOTIFY boardChanged)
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
    Q_PROPERTY(QString sessionsProvider READ sessionsProvider WRITE setSessionsProvider NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsStatus READ sessionsStatus WRITE setSessionsStatus NOTIFY sessionsChanged)
    Q_PROPERTY(QVariantMap sessions READ sessions NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsError READ sessionsError NOTIFY sessionsChanged)
    Q_PROPERTY(QString sessionsDetail READ sessionsDetail NOTIFY sessionsChanged)
    Q_PROPERTY(QVariantList sessionsProviderChoices READ sessionsProviderChoices NOTIFY sessionsChanged)
    Q_PROPERTY(QVariantList sessionsStatusChoices READ sessionsStatusChoices NOTIFY sessionsChanged)
    Q_PROPERTY(QStringList sessionsRanges READ sessionsRanges CONSTANT)
    Q_PROPERTY(QString iconAssetsDir READ iconAssetsDir CONSTANT)

public:
    explicit Backend(QObject *parent = nullptr);
    ~Backend() override;

    QString summary() const { return m_summary; }
    QString error() const { return m_error; }
    QString detail() const { return m_detail; }
    QVariantList providers() const { return m_providers; }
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
    QString sessionsProvider() const { return m_sessionsProvider; }
    QString sessionsStatus() const { return m_sessionsStatus; }
    QVariantMap sessions() const { return m_sessions; }
    QString sessionsError() const { return m_sessionsError; }
    QString sessionsDetail() const { return m_sessionsDetail; }
    QVariantList sessionsProviderChoices() const { return m_sessionsProviderChoices; }
    QVariantList sessionsStatusChoices() const { return m_sessionsStatusChoices; }
    QStringList sessionsRanges() const { return {"24h", "7d", "30d", "90d"}; }
    QString iconAssetsDir() const;

    void setPage(const QString &page);
    void setUsageMetric(const QString &metric);
    void setUsageRange(const QString &range);
    void setUsageProvider(const QString &provider);
    void setSessionsRange(const QString &range);
    void setSessionsProvider(const QString &provider);
    void setSessionsStatus(const QString &status);

    Q_INVOKABLE void primaryAction();
    Q_INVOKABLE void reload();
    Q_INVOKABLE void reloadUsage();
    Q_INVOKABLE void reloadSessions();
    Q_INVOKABLE void applyStatus(const QByteArray &json);
    Q_INVOKABLE void applyUsage(const QByteArray &json);
    Q_INVOKABLE void applySessions(const QByteArray &json);
    Q_INVOKABLE QStringList iconCandidates(const QString &iconId, bool lightSurface) const;
    Q_INVOKABLE QString providerLabel(const QString &provider) const;
    Q_INVOKABLE QString sessionStatusLabel(const QString &status) const;

signals:
    void boardChanged();
    void pageChanged();
    void usageChanged();
    void sessionsChanged();

private:
    void fail(const QString &error, const QString &detail);
    void failUsage(const QString &error, const QString &detail);
    void failSessions(const QString &error, const QString &detail);
    void refreshUsageProviderChoices();
    void refreshSessionsChoices();

    QProcess m_process;
    QProcess m_usageProcess;
    QProcess m_sessionsProcess;
    bool m_failedToStart = false;
    bool m_usageFailedToStart = false;
    bool m_sessionsFailedToStart = false;
    int m_sessionsEpoch = 0;
    int m_sessionsRunningEpoch = 0;
    QString m_program;
    QString m_summary;
    QString m_error;
    QString m_detail;
    QVariantList m_providers;
    QString m_page = QStringLiteral("board");
    QString m_usageMetric = QStringLiteral("cost");
    QString m_usageRange = QStringLiteral("24h");
    QString m_usageProvider = QStringLiteral("all");
    QVariantMap m_usage;
    QString m_usageError;
    QString m_usageDetail;
    QVariantList m_usageProviderChoices;
    QString m_sessionsRange = QStringLiteral("24h");
    QString m_sessionsProvider = QStringLiteral("all");
    QString m_sessionsStatus = QStringLiteral("all");
    QVariantMap m_sessions;
    QString m_sessionsError;
    QString m_sessionsDetail;
    QVariantList m_sessionsProviderChoices;
    QVariantList m_sessionsStatusChoices;
};
