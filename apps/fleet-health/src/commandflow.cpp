#include "commandflow.h"

#include <QClipboard>
#include <QGuiApplication>
#include <QHostAddress>
#include <QJsonDocument>
#include <QJsonObject>
#include <QUrl>

#include <csignal>
#include <unistd.h>
#ifdef Q_OS_LINUX
#include <sys/prctl.h>
#endif

QString jsonText(const QJsonValue &value) {
    return value.isString() ? value.toString() : QString();
}

QString localWebUrl(const QJsonValue &value) {
    const QUrl url(jsonText(value), QUrl::StrictMode);
    const bool web = url.scheme() == QLatin1String("http") || url.scheme() == QLatin1String("https");
    const bool local = url.host() == QLatin1String("localhost") || QHostAddress(url.host()).isLoopback();
    return url.isValid() && web && local && url.userInfo().isEmpty() ? url.toString(QUrl::FullyEncoded) : QString();
}

QString processDetail(QProcess &process) {
    const QByteArray out = process.readAllStandardOutput();
    const QByteArray err = process.readAllStandardError();
    return QString::fromUtf8(err.isEmpty() ? out : err).trimmed();
}

CommandFlow::CommandFlow(const QString &program, const QString &loadCommand, const QString &loadProblem, const QString &resultKey, OnClose onClose,
                         QObject *parent)
    : QObject(parent), m_program(program), m_loadCommand(loadCommand), m_loadProblem(loadProblem), m_resultKey(resultKey), m_onClose(onClose),
      m_runProcess(new QProcess(this)) {
    if (m_onClose == OnClose::Stop) {
        // Its own group, so stopping reaches all of it. The window's terminal
        // no longer signals it, so it asks to be told when the window dies
        // without closing it.
        m_runProcess->setChildProcessModifier([] {
            ::setpgid(0, 0);
#ifdef Q_OS_LINUX
            ::prctl(PR_SET_PDEATHSIG, SIGTERM);
#endif
        });
    }
    connect(&m_loadProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            failChoices(m_loadProcess.errorString());
    });
    connect(&m_loadProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (status == QProcess::NormalExit && code == 0)
            applyChoices(m_loadProcess.readAllStandardOutput());
        else
            failChoices(processDetail(m_loadProcess));
    });
    connect(m_runProcess, &QProcess::errorOccurred, this, [this](QProcess::ProcessError error) {
        if (error == QProcess::FailedToStart)
            failRun(m_runProcess->errorString());
    });
    connect(m_runProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        if (status == QProcess::NormalExit && code == 0)
            applyResult(m_runProcess->readAllStandardOutput());
        else
            failRun(processDetail(*m_runProcess));
    });
}

CommandFlow::~CommandFlow() {
    m_loadProcess.disconnect();
    m_runProcess->disconnect();
    if (m_loadProcess.state() != QProcess::NotRunning) {
        m_loadProcess.kill();
        m_loadProcess.waitForFinished(1000);
    }
    if (m_runProcess->state() == QProcess::NotRunning)
        return;
    if (m_onClose == OnClose::Finish) {
        // ~QProcess kills its child, and this one may be in the middle of a commit.
        m_runProcess->waitForBytesWritten(1000);
        m_runProcess->setParent(nullptr);
        return;
    }
    stopRun();
}

void CommandFlow::stopRun() {
    const auto group = static_cast<pid_t>(m_runProcess->processId());
    if (group <= 0 || ::kill(-group, SIGTERM) != 0)
        m_runProcess->terminate();
    // tracefleet-health needs up to a second to force a CLI that ignores the
    // signal. Killing it sooner would leave that CLI behind.
    const bool ended = m_runProcess->waitForFinished(3000);
    if (group > 0)
        ::kill(-group, SIGKILL);
    if (!ended) {
        m_runProcess->kill();
        m_runProcess->waitForFinished(1000);
    }
}

bool CommandFlow::canRun() const {
    return m_phase == QLatin1String("ready") || m_phase == QLatin1String("failed");
}

void CommandFlow::load() {
    if (m_phase == QLatin1String("loading") || m_phase == QLatin1String("running"))
        return;
    m_phase = QStringLiteral("loading");
    m_problem.clear();
    m_detail.clear();
    m_result.clear();
    emit changed();
    m_loadProcess.start(m_program, {m_loadCommand, "--json"});
}

void CommandFlow::run(const QStringList &args, const QByteArray &input) {
    if (!canRun())
        return;
    m_phase = QStringLiteral("running");
    m_detail.clear();
    emit changed();
    m_runProcess->start(m_program, args);
    m_runProcess->write(input);
    m_runProcess->closeWriteChannel();
}

void CommandFlow::copy(const QString &key) const {
    QGuiApplication::clipboard()->setText(m_result.value(key).toString());
}

void CommandFlow::applyChoices(const QByteArray &json) {
    const QJsonDocument document = QJsonDocument::fromJson(json);
    if (!document.isObject()) {
        failChoices(QString());
        return;
    }
    m_choices = document.object().toVariantMap();
    m_problem = jsonText(document.object().value("problem"));
    m_detail.clear();
    m_phase = QStringLiteral("ready");
    emit changed();
}

void CommandFlow::applyResult(const QByteArray &json) {
    const QJsonObject object = QJsonDocument::fromJson(json).object();
    if (jsonText(object.value(m_resultKey)).isEmpty()) {
        failRun(tr("The answer could not be read. Check T3 before you try again."));
        return;
    }
    m_result = object.toVariantMap();
    m_result.insert(QStringLiteral("link"), localWebUrl(object.value("link")));
    m_problem.clear();
    m_detail.clear();
    m_phase = QStringLiteral("done");
    emit changed();
}

void CommandFlow::failChoices(const QString &detail) {
    m_choices.clear();
    m_problem = m_loadProblem;
    m_detail = detail;
    m_phase = QStringLiteral("ready");
    emit changed();
}

void CommandFlow::failRun(const QString &detail) {
    m_detail = detail;
    m_phase = QStringLiteral("failed");
    emit changed();
}
