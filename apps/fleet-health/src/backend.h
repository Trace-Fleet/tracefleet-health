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
    QString iconAssetsDir() const;

    void setPage(const QString &page);
    void setUsageMetric(const QString &metric);
    void setUsageRange(const QString &range);
    void setUsageProvider(const QString &provider);

    Q_INVOKABLE void primaryAction();
    Q_INVOKABLE void reload();
    Q_INVOKABLE void reloadUsage();
    Q_INVOKABLE void applyStatus(const QByteArray &json);
    Q_INVOKABLE void applyUsage(const QByteArray &json);
    Q_INVOKABLE QStringList iconCandidates(const QString &iconId, bool lightSurface) const;
    Q_INVOKABLE QString providerLabel(const QString &provider) const;

signals:
    void boardChanged();
    void pageChanged();
    void usageChanged();

private:
    void fail(const QString &error, const QString &detail);
    void failUsage(const QString &error, const QString &detail);
    void refreshUsageProviderChoices();

    QProcess m_process;
    QProcess m_usageProcess;
    bool m_failedToStart = false;
    bool m_usageFailedToStart = false;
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
};
