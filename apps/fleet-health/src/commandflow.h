#pragma once

#include <QByteArray>
#include <QJsonValue>
#include <QObject>
#include <QProcess>
#include <QString>
#include <QStringList>
#include <QVariantMap>

QString jsonText(const QJsonValue &value);
// The link, or nothing unless it is a web link to this machine.
QString localWebUrl(const QJsonValue &value);
QString processDetail(QProcess &process);

// The work behind one dialog: read its choices, then run one command. Each
// side runs once at a time, and neither blocks the window.
class CommandFlow : public QObject {
    Q_OBJECT
    // idle, loading, ready, running, done or failed.
    Q_PROPERTY(QString phase READ phase NOTIFY changed)
    Q_PROPERTY(QVariantMap choices READ choices NOTIFY changed)
    Q_PROPERTY(QString problem READ problem NOTIFY changed)
    Q_PROPERTY(QString detail READ detail NOTIFY changed)
    Q_PROPERTY(QVariantMap result READ result NOTIFY changed)

public:
    // What happens to a running command when the window closes.
    enum class OnClose { Stop, Finish };

    // `loadProblem` is the problem code of a failed load, and `resultKey` the
    // field every good answer has.
    CommandFlow(const QString &program, const QString &loadCommand, const QString &loadProblem, const QString &resultKey, OnClose onClose,
                QObject *parent = nullptr);
    ~CommandFlow() override;

    QString phase() const { return m_phase; }
    QVariantMap choices() const { return m_choices; }
    QString problem() const { return m_problem; }
    QString detail() const { return m_detail; }
    QVariantMap result() const { return m_result; }

    bool canRun() const;
    void run(const QStringList &args, const QByteArray &input);

    Q_INVOKABLE void load();
    Q_INVOKABLE void copy(const QString &key) const;
    Q_INVOKABLE void applyChoices(const QByteArray &json);
    Q_INVOKABLE void applyResult(const QByteArray &json);

signals:
    void changed();

private:
    void stopRun();
    void failChoices(const QString &detail);
    void failRun(const QString &detail);

    QString m_program;
    QString m_loadCommand;
    QString m_loadProblem;
    QString m_resultKey;
    OnClose m_onClose;
    QProcess m_loadProcess;
    QProcess *m_runProcess;
    QString m_phase = QStringLiteral("idle");
    QVariantMap m_choices;
    QString m_problem;
    QString m_detail;
    QVariantMap m_result;
};
