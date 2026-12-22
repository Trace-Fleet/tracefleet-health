#pragma once

#include <QByteArray>
#include <QFileSystemWatcher>
#include <QObject>
#include <QString>
#include <QTimer>

// Display and accessibility choices, shared with the Omarchy bar through one
// JSON file and followed live: an edit by either side shows in both.
class Preferences : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString palette READ palette WRITE setPalette NOTIFY changed)
    Q_PROPERTY(int textScale READ textScale WRITE setTextScale NOTIFY changed)
    Q_PROPERTY(bool strongBorders READ strongBorders WRITE setStrongBorders NOTIFY changed)
    Q_PROPERTY(bool focusRings READ focusRings WRITE setFocusRings NOTIFY changed)
    Q_PROPERTY(bool reducedMotion READ reducedMotion WRITE setReducedMotion NOTIFY changed)
    Q_PROPERTY(bool autoHideWhenHealthy READ autoHideWhenHealthy WRITE setAutoHideWhenHealthy NOTIFY changed)
    Q_PROPERTY(QString path READ path CONSTANT)
    Q_PROPERTY(bool saveFailed READ saveFailed NOTIFY saveFailedChanged)

public:
    struct Values {
        QString palette = QStringLiteral("default");
        int textScale = 100;
        bool strongBorders = false;
        bool focusRings = true;
        bool reducedMotion = false;
        bool autoHideWhenHealthy = false;
        bool operator==(const Values &other) const;
        bool operator!=(const Values &other) const { return !(*this == other); }
    };

    static constexpr qint64 MaxBytes = 16 * 1024;

    // Tests pass their own file; otherwise the environment decides.
    explicit Preferences(const QString &path = {}, QObject *parent = nullptr);

    static QString defaultPath();
    static Values parse(const QByteArray &json);
    static QByteArray serialize(const Values &values);

    QString path() const { return m_path; }
    Values values() const { return m_values; }
    QString palette() const { return m_values.palette; }
    int textScale() const { return m_values.textScale; }
    bool strongBorders() const { return m_values.strongBorders; }
    bool focusRings() const { return m_values.focusRings; }
    bool reducedMotion() const { return m_values.reducedMotion; }
    bool autoHideWhenHealthy() const { return m_values.autoHideWhenHealthy; }
    // True after a change could not be written; the change was not applied.
    bool saveFailed() const { return m_saveFailed; }

    void setPalette(const QString &palette);
    void setTextScale(int percent);
    void setStrongBorders(bool on);
    void setFocusRings(bool on);
    void setReducedMotion(bool on);
    void setAutoHideWhenHealthy(bool on);

    // False when the file is a symlink or cannot be written; nothing changes then.
    bool save(const Values &values);

signals:
    void changed();
    void saveFailedChanged();

private:
    void reload();
    void watch();
    void update(Values next);
    void setSaveFailed(bool failed);

    QString m_path;
    Values m_values;
    bool m_saveFailed = false;
    QFileSystemWatcher m_watcher;
    QTimer m_debounce;
};
