#pragma once

#include <QByteArray>
#include <QObject>
#include <QProcess>
#include <QString>
#include <QVariantList>

// Reads `tracefleet-health status` and keeps the provider board the window shows.
class Backend : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString summary READ summary NOTIFY boardChanged)
    Q_PROPERTY(QString error READ error NOTIFY boardChanged)
    Q_PROPERTY(QString detail READ detail NOTIFY boardChanged)
    Q_PROPERTY(QVariantList providers READ providers NOTIFY boardChanged)

public:
    explicit Backend(QObject *parent = nullptr);
    ~Backend() override;

    QString summary() const { return m_summary; }
    QString error() const { return m_error; }
    QString detail() const { return m_detail; }
    QVariantList providers() const { return m_providers; }

    Q_INVOKABLE void primaryAction();
    Q_INVOKABLE void reload();
    // Applies one status document. Reload uses this after the command exits.
    Q_INVOKABLE void applyStatus(const QByteArray &json);

signals:
    void boardChanged();

private:
    void fail(const QString &error, const QString &detail);

    QProcess m_process;
    bool m_failedToStart = false;
    QString m_program;
    QString m_summary;
    QString m_error;
    QString m_detail;
    QVariantList m_providers;
};
