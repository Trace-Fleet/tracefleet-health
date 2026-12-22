// Theme watching follows Omacut (MIT, David Heinemeier Hansson).
#include "theme.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QList>
#include <QRegularExpression>
#include <QStandardPaths>
#include <algorithm>
#include <cmath>

namespace {

// Without Omarchy: a dark surface and Omarchy's fallback yellow.
const QHash<QString, QColor> &fallbackColors() {
    static const QHash<QString, QColor> colors{
        {"accent", QColor("#FFD60A")},  {"background", QColor("#0e0e10")}, {"foreground", QColor("#e6e6e9")},
        {"selection", QColor("#3a3a40")}, {"muted", QColor("#5c5c66")},    {"red", QColor("#f7768e")},
        {"green", QColor("#9ece6a")},   {"yellow", QColor("#e0af68")},     {"orange", QColor("#ff9e64")},
        {"blue", QColor("#7aa2f7")},    {"magenta", QColor("#bb9af7")},    {"cyan", QColor("#7dcfff")},
    };
    return colors;
}

// Older and hand-made themes name some colors differently. Each key takes the
// first of its other names the theme has, in the order omarchy-theme-color
// (Omarchy's full resolver) tries them.
const QList<QStringList> &aliases() {
    static const QList<QStringList> aliases{
        {"background", "bg", "color0"}, {"foreground", "fg", "color7"}, {"red", "color1"},
        {"green", "color2"}, {"yellow", "color3"}, {"blue", "color4"}, {"magenta", "color5", "purple"},
        {"cyan", "color6"}, {"muted", "color8", "dark_foreground"},
        {"selection", "selection_background", "color8", "background"}, {"orange", "yellow"},
    };
    return aliases;
}

// The colorblind and high-contrast palettes never lean on red against green:
// blue for good, amber for warning, magenta for urgent, grey for idle. Each
// clears 4.5:1 on every official Omarchy theme surface of its kind; high
// contrast also replaces the surfaces and text with black and white.
const QHash<QString, QHash<QString, QColor>> &paletteTable() {
    static const QHash<QString, QHash<QString, QColor>> table{
        {"colorblind/dark",
         {{"good", QColor("#8FD3FF")}, {"warning", QColor("#FFCF4D")}, {"urgent", QColor("#FFB3E2")}, {"muted", QColor("#C8C8C8")}}},
        {"colorblind/light",
         {{"good", QColor("#004F8C")}, {"warning", QColor("#7A4E00")}, {"urgent", QColor("#9C0060")}, {"muted", QColor("#505050")}}},
        {"high-contrast/dark",
         {{"good", QColor("#C4F4FF")}, {"warning", QColor("#FFEA8A")}, {"urgent", QColor("#FFCCEF")}, {"muted", QColor("#E0E0E0")},
          {"background", QColor("#000000")}, {"foreground", QColor("#FFFFFF")}, {"secondary", QColor("#E0E0E0")},
          {"selection", QColor("#8A8A8A")}}},
        {"high-contrast/light",
         {{"good", QColor("#002B55")}, {"warning", QColor("#4A2F00")}, {"urgent", QColor("#66003D")}, {"muted", QColor("#2B2B2B")},
          {"background", QColor("#FFFFFF")}, {"foreground", QColor("#000000")}, {"secondary", QColor("#2B2B2B")},
          {"selection", QColor("#6E6E6E")}}},
    };
    return table;
}

double luminance(const QColor &c) {
    auto linear = [](double v) { return v <= .04045 ? v / 12.92 : std::pow((v + .055) / 1.055, 2.4); };
    return .2126 * linear(c.redF()) + .7152 * linear(c.greenF()) + .0722 * linear(c.blueF());
}

// Omarchy's floor for text on a surface. 4.5:1 is the WCAG AA body-text ratio.
double contrastRatio(const QColor &ink, const QColor &surface) {
    const double inkL = luminance(ink), surfaceL = luminance(surface);
    const double lighter = inkL > surfaceL ? inkL : surfaceL;
    const double darker = inkL > surfaceL ? surfaceL : inkL;
    return (lighter + 0.05) / (darker + 0.05);
}

} // namespace

Theme::Theme(const QString &directory, QObject *parent, const QString &hyprctl, const QString &hyprlandEvents)
    : QObject(parent),
      m_directory(directory.isEmpty() ? QDir::homePath() + "/.local/state/omarchy/current" : directory) {
    m_debounce.setSingleShot(true);
    m_debounce.setInterval(80);
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, [this] { m_debounce.start(); });
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, [this] { m_debounce.start(); });
    connect(&m_debounce, &QTimer::timeout, this, &Theme::reload);

    // Corners follow Hyprland's effective rounding, which themes and personal
    // overrides can both set, so ask hyprctl rather than reading its config.
    // Without Hyprland the corners stay sharp, like Omarchy's default.
    const bool hyprland = directory.isEmpty() && !qEnvironmentVariableIsEmpty("HYPRLAND_INSTANCE_SIGNATURE");
    m_hyprctl = !hyprctl.isEmpty() ? hyprctl : hyprland ? QStandardPaths::findExecutable("hyprctl") : QString();
    m_roundingTimeout.setSingleShot(true);
    m_roundingTimeout.setInterval(500);
    connect(&m_roundingTimeout, &QTimer::timeout, &m_roundingProcess, &QProcess::kill);
    connect(&m_roundingProcess, &QProcess::errorOccurred, this, [this] { m_roundingTimeout.stop(); });
    connect(&m_roundingProcess, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
        m_roundingTimeout.stop();
        const auto value = QJsonDocument::fromJson(m_roundingProcess.readAllStandardOutput()).object().value("int");
        if (code == 0 && status == QProcess::NormalExit && value.isDouble() && value.toInt(-1) >= 0
            && value.toInt() != m_radius) {
            m_radius = value.toInt();
            emit changed();
        }
        if (m_roundingAgain) {
            m_roundingAgain = false;
            refreshRounding();
        }
    });

    // Hyprland announces a reload on its event socket once the new values are
    // in effect (a theme switch, the user's own config), so ask again then
    // rather than polling.
    const QString events = !hyprlandEvents.isEmpty() ? hyprlandEvents
                         : hyprland ? qEnvironmentVariable("XDG_RUNTIME_DIR") + "/hypr/"
                                          + qEnvironmentVariable("HYPRLAND_INSTANCE_SIGNATURE") + "/.socket2.sock"
                                    : QString();
    connect(&m_events, &QLocalSocket::readyRead, this, [this] {
        while (m_events.canReadLine())
            if (m_events.readLine().startsWith("configreloaded>>"))
                refreshRounding();
    });
    // Asked again on every connection, since a reload may have come between.
    connect(&m_events, &QLocalSocket::connected, this, [this] {
        m_reconnect.setInterval(1000);
        refreshRounding();
    });
    // A socket that can't be reached or drops is tried again, less often each time.
    m_reconnect.setSingleShot(true);
    m_reconnect.setInterval(1000);
    connect(&m_events, &QLocalSocket::disconnected, &m_reconnect, qOverload<>(&QTimer::start));
    connect(&m_events, &QLocalSocket::errorOccurred, &m_reconnect, qOverload<>(&QTimer::start));
    connect(&m_reconnect, &QTimer::timeout, this, [this, events] {
        m_reconnect.setInterval(std::min(m_reconnect.interval() * 2, 60000));
        m_events.abort();
        m_events.connectToServer(events, QIODevice::ReadOnly);
    });
    if (!events.isEmpty())
        m_events.connectToServer(events, QIODevice::ReadOnly);
    refreshRounding();
    reload();
}

Theme::~Theme() {
    // Nothing reconnects or asks again while the members go.
    m_events.disconnect();
    m_roundingProcess.disconnect();
    if (m_roundingProcess.state() != QProcess::NotRunning) {
        m_roundingProcess.kill();
        m_roundingProcess.waitForFinished(1000);
    }
}

void Theme::refreshRounding() {
    if (m_hyprctl.isEmpty())
        return;
    // A query still running may have read the value from before the reload.
    if (m_roundingProcess.state() != QProcess::NotRunning) {
        m_roundingAgain = true;
        return;
    }
    m_roundingProcess.start(m_hyprctl, {"-j", "getoption", "decoration:rounding"});
    m_roundingTimeout.start();
}

// Every `key = "#rrggbb"` in a colors.toml, quoted or bare, with or without a
// trailing comment, and whether the theme is light: its `mode`, a light.mode
// file beside it, or failing both a light background, as Omarchy decides it.
Theme::Palette Theme::readThemeColors(const QString &path) {
    Palette palette;
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return palette;
    static const QRegularExpression entry(R"re(^\s*([a-z0-9_]+)\s*=\s*(["']?)(#[0-9a-fA-F]{6}|light|dark)\2\s*(#.*)?$)re");
    QHash<QString, QString> modes;
    while (!file.atEnd()) {
        const auto match = entry.match(QString::fromUtf8(file.readLine()).trimmed());
        if (!match.hasMatch())
            continue;
        const QString key = match.captured(1), value = match.captured(3);
        if (value.startsWith('#'))
            palette.colors.insert(key, QColor(value));
        else
            modes.insert(key, value);
    }
    for (const QStringList &names : aliases())
        for (const QString &name : names.mid(1))
            if (!palette.colors.contains(names.first()) && palette.colors.contains(name))
                palette.colors.insert(names.first(), palette.colors.value(name));

    QString mode = modes.value("mode", modes.value("theme_type"));
    if (mode.isEmpty() && QFileInfo::exists(QFileInfo(path).absolutePath() + "/light.mode"))
        mode = "light";
    if (mode.isEmpty() && palette.colors.contains("background")) {
        const QColor background = palette.colors.value("background");
        mode = background.red() + background.green() + background.blue() > 382 ? "light" : "dark";
    }
    palette.light = mode == "light";
    return palette;
}

QColor Theme::paletteColor(const QString &role) const {
    const auto table = paletteTable().constFind(m_palette + (m_light ? "/light" : "/dark"));
    return table == paletteTable().constEnd() ? QColor() : table->value(role);
}

void Theme::setPalette(const QString &palette) {
    if (palette == m_palette || (palette != QLatin1String("default") && !paletteTable().contains(palette + "/dark")))
        return;
    m_palette = palette;
    emit changed();
}

QColor Theme::roleInk(const QString &role, const QColor &fallback) const {
    const QColor chosen = paletteColor(role);
    if (!chosen.isValid())
        return fallback;
    return contrast(chosen, background()) >= 4.5 ? chosen : foreground();
}

QColor Theme::color(const QString &key) const {
    if (key == QLatin1String("background") || key == QLatin1String("foreground") || key == QLatin1String("selection"))
        if (const QColor chosen = paletteColor(key); chosen.isValid())
            return chosen;
    if (const auto it = m_colors.constFind(key); it != m_colors.constEnd())
        return *it;
    return fallbackColors().value(key, fallbackColors().value("foreground"));
}

QVariantMap Theme::colors() const {
    QVariantMap colors;
    for (auto it = fallbackColors().begin(); it != fallbackColors().end(); ++it)
        colors.insert(it.key(), it.value());
    for (auto it = m_colors.begin(); it != m_colors.end(); ++it)
        colors.insert(it.key(), it.value());
    for (const QString &key : {QStringLiteral("background"), QStringLiteral("foreground"), QStringLiteral("selection")})
        colors.insert(key, color(key));
    return colors;
}

// Black or white, whichever reads on the accent (WCAG relative luminance).
QColor Theme::accentForeground() const {
    return luminance(accent()) > .179 ? QColor("black") : QColor("white");
}

double Theme::contrast(const QColor &a, const QColor &b) {
    return contrastRatio(a, b);
}

double Theme::contrastOn(const QColor &color) const {
    return contrast(color, background());
}

bool Theme::textReadsOn(const QColor &fill) const {
    return fill.isValid() && fill.alpha() > 0 && contrast(foreground(), fill) >= 4.5 && contrast(secondary(), fill) >= 4.5;
}

// The first named palette color that clears `minimum` on the background.
// Foreground is the last resort when every named color fails.
QColor Theme::firstReadable(const QStringList &keys, double minimum) const {
    const QColor ground = background();
    for (const QString &key : keys) {
        const QColor candidate = color(key);
        if (contrast(candidate, ground) >= minimum)
            return candidate;
    }
    return foreground();
}

// The slot when it reaches 4.5:1 on the background. On a dark theme the next
// try is accent, then foreground. On a light theme the next try is foreground.
QColor Theme::ink(const QString &slot) const {
    const QColor surface = background();
    const QColor chosen = color(slot);
    if (contrastRatio(chosen, surface) >= 4.5)
        return chosen;
    if (!m_light) {
        const QColor brand = accent();
        if (contrastRatio(brand, surface) >= 4.5)
            return brand;
    }
    return foreground();
}

// Quiet text. `muted` stays when it already clears WCAG AA (4.5:1), which is
// the usual light-theme case. Otherwise yellow, then accent, then foreground.
// Matte Black's yellow is color3 (`#b91c1c`, a dark red) and fails on `#121212`,
// so it must not become the label color.
QColor Theme::secondary() const {
    if (const QColor chosen = paletteColor(QStringLiteral("secondary")); chosen.isValid())
        return chosen;
    return firstReadable({"muted", "yellow", "accent", "foreground"}, 4.5);
}

// Vendor bars and swatches. Roles follow the fallback palette (orange, blue,
// green, red) and skip a theme color below the WCAG non-text 3:1 minimum, so
// Matte Black's dark yellow is never a bar. Providers are claimed in a fixed
// order and a later provider skips a hue an earlier one already took, so
// Claude and Gemini do not both land on Matte Black's only readable red.
QColor Theme::vendorMark(const QString &provider) const {
    const QList<QPair<QString, QStringList>> order{
        {QStringLiteral("anthropic"), {QStringLiteral("orange"), QStringLiteral("yellow"), QStringLiteral("red"),
                                        QStringLiteral("accent"), QStringLiteral("foreground")}},
        {QStringLiteral("xai"), {QStringLiteral("blue"), QStringLiteral("cyan"), QStringLiteral("magenta"),
                                  QStringLiteral("accent"), QStringLiteral("foreground")}},
        {QStringLiteral("openai"), {QStringLiteral("green"), QStringLiteral("cyan"), QStringLiteral("blue"),
                                     QStringLiteral("accent"), QStringLiteral("foreground")}},
        {QStringLiteral("google"), {QStringLiteral("red"), QStringLiteral("magenta"), QStringLiteral("orange"),
                                     QStringLiteral("accent"), QStringLiteral("foreground")}},
    };
    QList<QColor> claimed;
    QHash<QString, QColor> assigned;
    for (const auto &entry : order) {
        QColor mark;
        bool found = false;
        for (const QString &role : entry.second) {
            const QColor candidate = color(role);
            if (contrast(candidate, background()) < 3.0 || claimed.contains(candidate))
                continue;
            mark = candidate;
            found = true;
            break;
        }
        if (!found)
            mark = firstReadable(entry.second, 3.0);
        claimed.append(mark);
        assigned.insert(entry.first, mark);
    }
    if (const auto it = assigned.constFind(provider); it != assigned.constEnd())
        return *it;
    return firstReadable({QStringLiteral("accent"), QStringLiteral("foreground")}, 3.0);
}

// Four distinct hues for input, cache read, cache write, and output, taken
// from the same palette as the vendor chart.
QColor Theme::typeMark(int index) const {
    static const QStringList roles{"cyan", "magenta", "yellow", "orange", "blue", "green", "red", "accent", "foreground"};
    QList<QColor> chosen;
    const QColor ground = background();
    for (const QString &role : roles) {
        const QColor candidate = color(role);
        if (contrast(candidate, ground) < 3.0 || chosen.contains(candidate))
            continue;
        chosen.append(candidate);
        if (chosen.size() == 4)
            break;
    }
    while (chosen.size() < 4)
        chosen.append(foreground());
    if (index < 0 || index >= chosen.size())
        return foreground();
    return chosen.at(index);
}

QColor Theme::boardNote() const {
    if (m_light)
        return foreground();
    return ink(QStringLiteral("yellow"));
}

QColor Theme::statusInk(const QString &state) const {
    if (state == QLatin1String("normal"))
        return roleInk(QStringLiteral("good"), ink(QStringLiteral("green")));
    if (state == QLatin1String("idle") || state == QLatin1String("notReporting"))
        return roleInk(QStringLiteral("muted"), foreground());
    if (state == QLatin1String("slower"))
        return severityInk(QStringLiteral("warning"));
    if (state == QLatin1String("failing"))
        return severityInk(QStringLiteral("urgent"));
    return foreground();
}

QColor Theme::severityInk(const QString &severity) const {
    if (severity == QLatin1String("warning"))
        return roleInk(QStringLiteral("warning"), ink(QStringLiteral("yellow")));
    if (severity == QLatin1String("urgent"))
        return roleInk(QStringLiteral("urgent"), ink(QStringLiteral("red")));
    return foreground();
}

QColor Theme::controlFill(bool selected) const {
    return selected ? accent() : background();
}

QColor Theme::controlInk(bool selected) const {
    return selected ? accentForeground() : foreground();
}

void Theme::reload() {
    const auto paths = m_watcher.files() + m_watcher.directories();
    if (!paths.isEmpty())
        m_watcher.removePaths(paths);

    // A theme switch replaces symlinks and files, so watch the parents too and
    // re-arm after every change. Watching the nearest existing ancestor means
    // installing Omarchy later works without restarting the app.
    QString ancestor = m_directory;
    while (!QFileInfo::exists(ancestor) && ancestor != "/")
        ancestor = QFileInfo(ancestor).absolutePath();
    QStringList candidates{ancestor, QFileInfo(ancestor).absolutePath(), m_directory,
                           m_directory + "/theme", m_directory + "/theme/colors.toml"};
    candidates.removeDuplicates();
    for (const auto &path : candidates)
        if (QFileInfo::exists(path))
            m_watcher.addPath(path);

    const Palette palette = readThemeColors(m_directory + "/theme/colors.toml");
    const bool light = palette.colors.isEmpty() ? false : palette.light;
    if (palette.colors != m_colors || light != m_light) {
        m_colors = palette.colors;
        m_light = light;
        emit changed();
    }
}
