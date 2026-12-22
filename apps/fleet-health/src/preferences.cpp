#include "preferences.h"

#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QSaveFile>
#include <QStringList>

namespace {

const QStringList &palettes() {
    static const QStringList names{QStringLiteral("default"), QStringLiteral("colorblind"), QStringLiteral("high-contrast")};
    return names;
}

bool validScale(int percent) {
    return percent == 100 || percent == 115 || percent == 130;
}

} // namespace

bool Preferences::Values::operator==(const Values &other) const {
    return palette == other.palette && textScale == other.textScale && strongBorders == other.strongBorders
        && focusRings == other.focusRings && reducedMotion == other.reducedMotion
        && autoHideWhenHealthy == other.autoHideWhenHealthy;
}

Preferences::Preferences(const QString &path, QObject *parent)
    : QObject(parent), m_path(path.isEmpty() ? defaultPath() : path) {
    m_debounce.setSingleShot(true);
    m_debounce.setInterval(80);
    connect(&m_watcher, &QFileSystemWatcher::fileChanged, this, [this] { m_debounce.start(); });
    connect(&m_watcher, &QFileSystemWatcher::directoryChanged, this, [this] { m_debounce.start(); });
    connect(&m_debounce, &QTimer::timeout, this, &Preferences::reload);
    reload();
}

QString Preferences::defaultPath() {
    if (const QString file = qEnvironmentVariable("TRACEFLEET_HEALTH_PREFERENCES_FILE"); !file.isEmpty())
        return file;
    QString config = qEnvironmentVariable("XDG_CONFIG_HOME");
    if (!QDir::isAbsolutePath(config))
        config = QDir::homePath() + QStringLiteral("/.config");
    return config + QStringLiteral("/tracefleet-health/preferences.json");
}

Preferences::Values Preferences::parse(const QByteArray &json) {
    Values values;
    if (json.size() > MaxBytes)
        return values;
    const QJsonDocument document = QJsonDocument::fromJson(json);
    if (!document.isObject())
        return values;
    const QJsonObject object = document.object();
    if (object.contains(QStringLiteral("version")) && object.value(QStringLiteral("version")) != QJsonValue(1))
        return values;
    const auto flag = [&object](const char *key, bool fallback) {
        const QJsonValue value = object.value(QLatin1String(key));
        return value.isBool() ? value.toBool() : fallback;
    };
    if (const QString palette = object.value(QStringLiteral("palette")).toString(); palettes().contains(palette))
        values.palette = palette;
    if (const QJsonValue scale = object.value(QStringLiteral("textScale")); scale.isDouble() && validScale(scale.toInt(-1))
        && scale.toDouble() == scale.toInt())
        values.textScale = scale.toInt();
    values.strongBorders = flag("strongBorders", values.strongBorders);
    values.focusRings = flag("focusRings", values.focusRings);
    values.reducedMotion = flag("reducedMotion", values.reducedMotion);
    values.autoHideWhenHealthy = flag("autoHideWhenHealthy", values.autoHideWhenHealthy);
    return values;
}

QByteArray Preferences::serialize(const Values &values) {
    QJsonObject object{
        {QStringLiteral("version"), 1},
        {QStringLiteral("palette"), values.palette},
        {QStringLiteral("textScale"), values.textScale},
        {QStringLiteral("strongBorders"), values.strongBorders},
        {QStringLiteral("focusRings"), values.focusRings},
        {QStringLiteral("reducedMotion"), values.reducedMotion},
        {QStringLiteral("autoHideWhenHealthy"), values.autoHideWhenHealthy},
    };
    return QJsonDocument(object).toJson(QJsonDocument::Indented);
}

bool Preferences::save(const Values &values) {
    const QFileInfo info(m_path);
    // A symlink here could point the write at any file the user owns.
    if (info.isSymLink())
        return false;
    const QString folder = info.absolutePath();
    if (!QFileInfo::exists(folder)) {
        if (!QDir().mkpath(QFileInfo(folder).absolutePath())
            || !QDir().mkdir(folder, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner))
            return false;
    }
    QSaveFile file(m_path);
    if (!file.open(QIODevice::WriteOnly))
        return false;
    file.setPermissions(QFile::ReadOwner | QFile::WriteOwner);
    const QByteArray bytes = serialize(values);
    if (file.write(bytes) != bytes.size() || !file.commit())
        return false;
    watch();
    return true;
}

void Preferences::update(Values next) {
    if (next == m_values)
        return;
    // The bar reads the file, so a value that is not on disk must not show here either.
    if (!save(next)) {
        setSaveFailed(true);
        return;
    }
    setSaveFailed(false);
    m_values = next;
    emit changed();
}

void Preferences::setSaveFailed(bool failed) {
    if (failed == m_saveFailed)
        return;
    m_saveFailed = failed;
    emit saveFailedChanged();
}

void Preferences::setPalette(const QString &palette) {
    if (!palettes().contains(palette))
        return;
    Values next = m_values;
    next.palette = palette;
    update(next);
}

void Preferences::setTextScale(int percent) {
    if (!validScale(percent))
        return;
    Values next = m_values;
    next.textScale = percent;
    update(next);
}

void Preferences::setStrongBorders(bool on) {
    Values next = m_values;
    next.strongBorders = on;
    update(next);
}

void Preferences::setFocusRings(bool on) {
    Values next = m_values;
    next.focusRings = on;
    update(next);
}

void Preferences::setReducedMotion(bool on) {
    Values next = m_values;
    next.reducedMotion = on;
    update(next);
}

void Preferences::setAutoHideWhenHealthy(bool on) {
    Values next = m_values;
    next.autoHideWhenHealthy = on;
    update(next);
}

// A save replaces the file by rename, which drops a watch on the old inode, so
// the folder is watched too and both are re-armed after every change. The
// nearest existing ancestor stands in until the folder exists.
void Preferences::watch() {
    const QStringList paths = m_watcher.files() + m_watcher.directories();
    if (!paths.isEmpty())
        m_watcher.removePaths(paths);
    QString ancestor = QFileInfo(m_path).absolutePath();
    while (!QFileInfo::exists(ancestor) && ancestor != QLatin1String("/"))
        ancestor = QFileInfo(ancestor).absolutePath();
    m_watcher.addPath(ancestor);
    if (QFileInfo::exists(m_path))
        m_watcher.addPath(m_path);
}

void Preferences::reload() {
    watch();
    Values next;
    const QFileInfo info(m_path);
    if (!info.isSymLink()) {
        QFile file(m_path);
        if (file.open(QIODevice::ReadOnly))
            next = parse(file.read(MaxBytes + 1));
    }
    if (next != m_values) {
        setSaveFailed(false);
        m_values = next;
        emit changed();
    }
}
