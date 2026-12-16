#include "backend.h"

#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QUrl>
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

QString assetsDir() {
    const QString chosen = qEnvironmentVariable("FLEET_HEALTH_ICON_ASSETS");
    if (!chosen.isEmpty())
        return chosen;
    return QStringLiteral("/usr/share/omarchy/shell/plugins/agents/assets");
}
}

Backend::Backend(QObject *parent) : QObject(parent), m_program(statusProgram()) {
    refreshUsageProviderChoices();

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
}

Backend::~Backend() {
    m_process.disconnect();
    m_usageProcess.disconnect();
    if (m_process.state() != QProcess::NotRunning) {
        m_process.kill();
        m_process.waitForFinished(1000);
    }
    if (m_usageProcess.state() != QProcess::NotRunning) {
        m_usageProcess.kill();
        m_usageProcess.waitForFinished(1000);
    }
}

QString Backend::iconAssetsDir() const {
    return assetsDir();
}

void Backend::setPage(const QString &page) {
    const QString next = page == QLatin1String("usage") ? QStringLiteral("usage") : QStringLiteral("board");
    if (m_page == next)
        return;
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

void Backend::primaryAction() {
    if (m_page == QLatin1String("usage"))
        reloadUsage();
    else
        reload();
}

void Backend::reload() {
    if (m_process.state() != QProcess::NotRunning)
        return;
    m_failedToStart = false;
    m_process.start(m_program, {"status"});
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

void Backend::fail(const QString &error, const QString &detail) {
    m_error = error;
    m_detail = detail;
    m_summary.clear();
    m_providers.clear();
    emit boardChanged();
}

void Backend::failUsage(const QString &error, const QString &detail) {
    m_usageError = error;
    m_usageDetail = detail;
    m_usage.clear();
    emit usageChanged();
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

QString Backend::providerLabel(const QString &provider) const {
    if (provider == QLatin1String("anthropic"))
        return QStringLiteral("Claude");
    if (provider == QLatin1String("xai"))
        return QStringLiteral("Grok");
    if (provider == QLatin1String("openai"))
        return QStringLiteral("Codex");
    if (provider == QLatin1String("google"))
        return QStringLiteral("Gemini");
    return provider;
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
