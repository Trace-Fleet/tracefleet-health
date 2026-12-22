#pragma once

#include <QColor>
#include <QFileSystemWatcher>
#include <QHash>
#include <QLocalSocket>
#include <QObject>
#include <QProcess>
#include <QStringList>
#include <QTimer>
#include <QVariantMap>

// Follows the Omarchy theme live: its whole palette, whether it is light or
// dark, and Hyprland's window rounding as radius.
class Theme : public QObject {
    Q_OBJECT
    Q_PROPERTY(QColor accent READ accent NOTIFY changed)
    Q_PROPERTY(QColor accentForeground READ accentForeground NOTIFY changed)
    Q_PROPERTY(QColor boardNote READ boardNote NOTIFY changed)
    Q_PROPERTY(QColor background READ background NOTIFY changed)
    Q_PROPERTY(QColor foreground READ foreground NOTIFY changed)
    Q_PROPERTY(QColor secondary READ secondary NOTIFY changed)
    Q_PROPERTY(QVariantMap colors READ colors NOTIFY changed)
    Q_PROPERTY(bool light READ light NOTIFY changed)
    Q_PROPERTY(int radius READ radius NOTIFY changed)
    Q_PROPERTY(QString palette READ palette WRITE setPalette NOTIFY changed)

public:
    // Tests pass a temp directory, a fake hyprctl, and their own event socket.
    explicit Theme(const QString &currentDirectory = {}, QObject *parent = nullptr, const QString &hyprctl = {},
                   const QString &hyprlandEvents = {});
    ~Theme() override;

    QColor accent() const { return color("accent"); }
    QColor accentForeground() const;
    QColor boardNote() const;
    QColor background() const { return color("background"); }
    QColor foreground() const { return color("foreground"); }
    QString palette() const { return m_palette; }
    // default, colorblind or high-contrast; anything else is ignored.
    void setPalette(const QString &palette);
    // The palette's own color for a status role (good, warning, urgent,
    // muted), or `fallback` when the theme default is in use.
    Q_INVOKABLE QColor roleInk(const QString &role, const QColor &fallback) const;
    QColor secondary() const;
    Q_INVOKABLE QColor ink(const QString &slot) const;
    Q_INVOKABLE QColor statusInk(const QString &state) const;
    Q_INVOKABLE QColor severityInk(const QString &severity) const;
    Q_INVOKABLE QColor controlFill(bool selected) const;
    Q_INVOKABLE QColor controlInk(bool selected) const;
    QVariantMap colors() const;
    bool light() const { return m_light; }
    int radius() const { return m_radius; }

    // WCAG relative-luminance contrast. `secondary` and the marks below only
    // accept a palette color that clears its minimum on the background.
    static double contrast(const QColor &a, const QColor &b);
    Q_INVOKABLE double contrastOn(const QColor &color) const;
    // True when both foreground and secondary clear 4.5:1 on `fill`. Hover and
    // tooltip fills use this so a selection chip cannot bury the text on it.
    Q_INVOKABLE bool textReadsOn(const QColor &fill) const;
    Q_INVOKABLE QColor vendorMark(const QString &provider) const;
    Q_INVOKABLE QColor typeMark(int index) const;

    struct Palette {
        QHash<QString, QColor> colors;
        bool light = false;
    };
    static Palette readThemeColors(const QString &path);

signals:
    void changed();

private:
    QColor color(const QString &key) const;
    QColor paletteColor(const QString &role) const;
    QColor firstReadable(const QStringList &keys, double minimum) const;
    void reload();
    void refreshRounding();

    QString m_directory;
    QHash<QString, QColor> m_colors;
    bool m_light = false;
    QFileSystemWatcher m_watcher;
    QTimer m_debounce;
    QString m_hyprctl;
    int m_radius = 0;
    QString m_palette = QStringLiteral("default");
    bool m_roundingAgain = false;
    QProcess m_roundingProcess;
    QTimer m_roundingTimeout;
    QLocalSocket m_events;
    QTimer m_reconnect;
};
