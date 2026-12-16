#include "backend.h"

#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QVariantMap>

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
}

Backend::Backend(QObject *parent) : QObject(parent), m_program(statusProgram()) {
    connect(&m_process, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error != QProcess::FailedToStart)
            return;
        m_failedToStart = true;
        fail(tr("Could not read provider health."), m_process.errorString());
    });
    connect(&m_process, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (m_failedToStart) {
            m_failedToStart = false;
            return;
        }
        const QByteArray out = m_process.readAllStandardOutput();
        const QByteArray err = m_process.readAllStandardError();
        if (status != QProcess::NormalExit || code != 0) {
            fail(tr("Could not read provider health."), QString::fromUtf8(err.isEmpty() ? out : err).trimmed());
            return;
        }
        applyStatus(out);
    });
}

Backend::~Backend() {
    // Nothing reconnects or updates the board while the members go.
    m_process.disconnect();
    if (m_process.state() != QProcess::NotRunning) {
        m_process.kill();
        m_process.waitForFinished(1000);
    }
}

void Backend::primaryAction() {
    reload();
}

void Backend::reload() {
    if (m_process.state() != QProcess::NotRunning)
        return;
    m_failedToStart = false;
    m_process.start(m_program, {"status"});
}

void Backend::fail(const QString &error, const QString &detail) {
    m_error = error;
    m_detail = detail;
    m_summary.clear();
    m_providers.clear();
    emit boardChanged();
}

void Backend::applyStatus(const QByteArray &json) {
    QJsonParseError parseError;
    const QJsonDocument document = QJsonDocument::fromJson(json, &parseError);
    if (parseError.error != QJsonParseError::NoError || !document.isObject()) {
        fail(tr("The status was not JSON."), parseError.errorString());
        return;
    }
    QVariantList providers;
    for (const QJsonValue &value : document.object().value("providers").toArray()) {
        if (!value.isObject())
            continue;
        const QJsonObject provider = value.toObject();
        const QString name = provider.value("name").toString();
        if (name.isEmpty())
            continue;
        providers.append(QVariantMap{{"name", name},
                                     {"pill", provider.value("pill").toString()},
                                     {"sentence", provider.value("sentence").toString()}});
    }
    m_summary = document.object().value("summary").toString();
    m_providers = providers;
    m_error.clear();
    m_detail.clear();
    emit boardChanged();
}
