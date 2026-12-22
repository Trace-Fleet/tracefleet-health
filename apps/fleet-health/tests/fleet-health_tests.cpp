#include <QClipboard>
#include <QDesktopServices>
#include <QDir>
#include <QFile>
#include <QGuiApplication>
#include <algorithm>
#include <QHash>
#include <QImage>
#include <cmath>
#include <functional>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLocalServer>
#include <QLocalSocket>
#include <QQmlApplicationEngine>
#include <QQmlComponent>
#include <QQmlContext>
#include <QQuickItem>
#include <QQuickStyle>
#include <QQuickWindow>
#include <QRegularExpression>
#include <QStandardPaths>
#include <QTemporaryDir>
#include <QTimeZone>
#include <csignal>
#include <QSignalSpy>
#include <QtTest>

#include "backend.h"
#include "preferences.h"
#include "theme.h"
#include "translator.h"

namespace {

// Defaults on a file no test writes. A test that changes a preference makes
// its own Preferences instead.
Preferences *defaultPreferences() {
    static Preferences *preferences = new Preferences(
        QDir::tempPath() + "/fleet-health-tests-" + QString::number(QCoreApplication::applicationPid()) + "/preferences.json");
    return preferences;
}

bool write(const QString &path, const QByteArray &contents) {
    QFile file(path);
    return file.open(QIODevice::WriteOnly) && file.write(contents) == contents.size();
}

double contrastRatio(const QColor &ink, const QColor &surface) {
    auto linear = [](double v) { return v <= .04045 ? v / 12.92 : std::pow((v + .055) / 1.055, 2.4); };
    auto luminance = [&](const QColor &color) {
        return .2126 * linear(color.redF()) + .7152 * linear(color.greenF()) + .0722 * linear(color.blueF());
    };
    const double a = luminance(ink), b = luminance(surface);
    const double lighter = a > b ? a : b;
    const double darker = a > b ? b : a;
    return (lighter + 0.05) / (darker + 0.05);
}

int lines(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readAll().count('\n') : 0;
}

// The window's item with this objectName. What a Repeater, ListView or Loader
// makes isn't a QObject child of the window, so findChild never finds it; walk
// the items instead. Popups aren't items: find those with findChild.
QQuickItem *item(QQuickItem *from, const QString &name) {
    for (auto *child : from->childItems()) {
        if (child->objectName() == name)
            return child;
        if (auto *found = item(child, name))
            return found;
    }
    return nullptr;
}

QList<QQuickItem *> items(QQuickItem *from, const QString &name) {
    QList<QQuickItem *> found;
    for (auto *child : from->childItems()) {
        if (child->objectName() == name)
            found << child;
        found += items(child, name);
    }
    return found;
}

// A hyprctl that answers with response.json beside it and counts its calls.
QString fakeHyprctl(const QString &directory) {
    const QString command = directory + "/hyprctl";
    write(command, "#!/bin/bash\necho >> '" + directory.toUtf8() + "/calls'\ncat '" + directory.toUtf8()
                       + "/response.json'\n");
    QFile::setPermissions(command, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return command;
}

QJsonObject readCatalog(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? QJsonDocument::fromJson(file.readAll()).object() : QJsonObject();
}

// The placeholders in a text, sorted: %1 to %99, and the count (%n, %Ln).
QStringList placeholders(const QString &text) {
    static const QRegularExpression placeholder("%L?(?:[1-9][0-9]?|n)");
    QStringList found;
    for (auto it = placeholder.globalMatch(text); it.hasNext();)
        found << it.next().captured();
    found.sort();
    return found;
}

// Every text the sources hand to qsTr() or tr(), and whether a call passes it
// a count. It walks the code a token at a time, so a string never hides a
// comment or the other way round, C++'s adjacent literals join, and QML's
// single quotes count. A text that isn't a literal can't be in a catalog.
QMap<QString, bool> translatables(const QString &folder, QStringList *problems) {
    QMap<QString, bool> found;
    for (const QFileInfo &info : QDir(folder).entryInfoList({"*.qml", "*.js", "*.cpp", "*.h"}, QDir::Files)) {
        QFile file(info.filePath());
        if (!file.open(QIODevice::ReadOnly))
            continue;
        const QString code = QString::fromUtf8(file.readAll());
        qsizetype i = 0;
        auto literal = [&](QString *text) {
            const QChar quote = code[i++];
            for (; i < code.size() && code[i] != quote; ++i) {
                if (code[i] == '\\' && i + 1 < code.size()) {
                    const QChar escaped = code[++i];
                    const int digits = escaped == 'u' ? 4 : escaped == 'x' ? 2 : 0;
                    bool hex = false;
                    const ushort unit = code.mid(i + 1, digits).toUShort(&hex, 16);
                    if (digits && hex) {
                        *text += QChar(unit);
                        i += digits;
                    } else {
                        *text += escaped == 'n' ? QChar('\n') : escaped == 't' ? QChar('\t') : escaped;
                    }
                } else {
                    *text += code[i];
                }
            }
            ++i;
        };
        auto skipSpace = [&] {
            while (i < code.size() && code[i].isSpace())
                ++i;
        };
        while (i < code.size()) {
            const QChar c = code[i];
            if (code.mid(i, 2) == "//") {
                i = code.indexOf('\n', i);
                if (i < 0)
                    break;
            } else if (code.mid(i, 2) == "/*") {
                i = code.indexOf("*/", i + 2);
                if (i < 0)
                    break;
                i += 2;
            } else if (c == '"' || c == '\'') {
                QString skipped;
                literal(&skipped);
            } else if (c.isLetter() || c == '_') {
                const qsizetype start = i;
                while (i < code.size() && (code[i].isLetterOrNumber() || code[i] == '_'))
                    ++i;
                const QString word = code.mid(start, i - start);
                skipSpace();
                if ((word != "qsTr" && word != "tr") || i >= code.size() || code[i] != '(')
                    continue;
                ++i;
                skipSpace();
                if (i >= code.size() || (code[i] != '"' && code[i] != '\'')) {
                    *problems << info.fileName() + ": not a literal: " + code.mid(start, 40);
                    continue;
                }
                QString text;
                do {
                    literal(&text);
                    skipSpace();
                } while (i < code.size() && code[i] == '"');
                // The arguments after the text, to the call's closing parenthesis.
                int depth = 0, commas = 0;
                while (i < code.size()) {
                    const QChar d = code[i];
                    if (d == '"' || d == '\'') {
                        QString skipped;
                        literal(&skipped);
                        continue;
                    }
                    if (d == '(' || d == '[' || d == '{')
                        ++depth;
                    else if ((d == ')' || d == ']' || d == '}') && depth-- == 0)
                        break;
                    else if (d == ',' && depth == 0)
                        ++commas;
                    ++i;
                }
                found[text] = found.value(text) || commas >= 2;
            } else {
                ++i;
            }
        }
    }
    return found;
}

struct RestoreEnv {
    QByteArray key;
    QByteArray previous;
    bool had = false;
    RestoreEnv(const char *name, const QByteArray &value) : key(name), previous(qgetenv(name)), had(qEnvironmentVariableIsSet(name)) {
        qputenv(key, value);
    }
    ~RestoreEnv() {
        if (had)
            qputenv(key, previous);
        else
            qunsetenv(key.constData());
    }
};

bool nearColor(const QColor &a, const QColor &b) {
    return qAbs(a.red() - b.red()) <= 3 && qAbs(a.green() - b.green()) <= 3 && qAbs(a.blue() - b.blue()) <= 3;
}

QString boardRole(QQuickItem *item) {
    for (QQuickItem *cursor = item; cursor; cursor = cursor->parentItem())
        if (!cursor->objectName().isEmpty())
            return cursor->objectName();
    return {};
}

bool onScreen(QQuickItem *item, QQuickWindow *window) {
    if (!item->isVisible() || item->opacity() < 0.99 || item->width() < 1 || item->height() < 1)
        return false;
    const QPointF center = item->mapToScene(QPointF(item->width() / 2, item->height() / 2));
    return QRectF(0, 0, window->width(), window->height()).contains(center);
}

// The painted surface behind a text item: a control's own background, else the
// nearest opaque rectangle, else the window. The sample point stays in the
// padding so it is the fill, not a glyph.
QPair<QColor, QPoint> surfaceBehind(QQuickItem *text, QQuickWindow *window) {
    for (QQuickItem *parent = text->parentItem(); parent; parent = parent->parentItem()) {
        if (QQuickItem *background = parent->property("background").value<QQuickItem *>()) {
            const QPointF local(background->width() > 16 ? 12.0 : qMax(1.0, background->width() / 2.0),
                                background->height() > 8 ? 4.0 : qMax(1.0, background->height() / 2.0));
            return {background->property("color").value<QColor>(), background->mapToScene(local).toPoint()};
        }
        if (!parent->property("text").toString().isEmpty())
            continue;
        const QColor own = parent->property("color").value<QColor>();
        if (own.isValid() && own.alpha() == 255) {
            const qreal left = text->mapToItem(parent, QPointF(0, 0)).x();
            const qreal x = left >= 2 ? left / 2 : parent->width() > 20 ? 12.0 : qMax(1.0, parent->width() / 2.0);
            const QPointF local(x, parent->height() > 10 ? 6.0 : qMax(1.0, parent->height() / 2.0));
            return {own, parent->mapToScene(local).toPoint()};
        }
    }
    return {window->color(), QPoint(window->width() - 8, window->height() - 8)};
}

void collectBoardText(QQuickItem *item, QQuickWindow *window, const QImage &grab, QHash<QString, int> *roles,
                      QStringList *problems) {
    const QString text = item->property("text").toString();
    const QVariant inkValue = item->property("color");
    if (onScreen(item, window) && !text.trimmed().isEmpty() && inkValue.isValid() && inkValue.canConvert<QColor>()) {
        const QColor ink = inkValue.value<QColor>();
        const auto surface = surfaceBehind(item, window);
        const QString role = boardRole(item);
        if (!role.isEmpty())
            (*roles)[role] += 1;
        if (!grab.rect().contains(surface.second)) {
            *problems << role + " \"" + text.left(40) + "\" has no painted surface";
        } else {
            const QColor painted = grab.pixelColor(surface.second);
            if (surface.first.isValid() && surface.first.alpha() == 255 && !nearColor(painted, surface.first))
                *problems << role + " \"" + text.left(40) + "\" painted " + painted.name() + " instead of "
                                 + surface.first.name();
            const QColor ground = surface.first.isValid() && surface.first.alpha() == 255 ? surface.first : painted;
            if (contrastRatio(ink, ground) < 4.5)
                *problems << role + " \"" + text.left(40) + "\" " + ink.name() + " on " + ground.name() + " is "
                                 + QString::number(contrastRatio(ink, ground), 'f', 2) + ":1";
        }
    }
    for (QQuickItem *child : item->childItems())
        collectBoardText(child, window, grab, roles, problems);
}

void requireRoles(const QHash<QString, int> &roles, const QStringList &required, QStringList *problems) {
    for (const QString &role : required)
        if (!roles.contains(role))
            *problems << "missing " + role;
}

QStringList boardContrastProblems(const QString &name, const QByteArray &toml) {
    QStringList problems;
    QTemporaryDir dir;
    if (!dir.isValid())
        return {"theme dir"};
    if (!toml.isEmpty()) {
        if (!QDir(dir.path()).mkpath("theme") || !write(dir.path() + "/theme/colors.toml", toml))
            return {name + " theme file"};
    }
    Translator translator(dir.path() + "/language");
    Theme theme(dir.path());
    if (contrastRatio(theme.controlInk(false), theme.controlFill(false)) < 4.5
        || contrastRatio(theme.controlInk(true), theme.controlFill(true)) < 4.5)
        problems << name + " control ink misses its fill";
    if ((name == QLatin1String("miasma") || name == QLatin1String("rose-pine") || name == QLatin1String("catppuccin-latte"))
        && contrastRatio(theme.accent(), theme.background()) >= 4.5)
        problems << name + " fixture no longer has an accent that fails on the page";
    Backend backend;
    QQmlApplicationEngine engine;
    QStringList warnings;
    QObject::connect(&engine, &QQmlEngine::warnings, &engine, [&](const QList<QQmlError> &errors) {
        for (const auto &error : errors)
            warnings << error.toString();
    });
    engine.rootContext()->setContextProperty("translator", &translator);
    engine.rootContext()->setContextProperty("theme", &theme);
    engine.rootContext()->setContextProperty("backend", &backend);
    engine.rootContext()->setContextProperty("preferences", defaultPreferences());
    engine.load(QUrl("qrc:/Main.qml"));
    auto *window = engine.rootObjects().isEmpty() ? nullptr : qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window)
        return {name + " window"};
    window->resize(960, 1700);
    if (!QTest::qWaitForWindowExposed(window))
        return {name + " not exposed"};

    const auto check = [&](const QStringList &required) {
        QTest::qWait(30);
        const QImage grab = window->grabWindow();
        QHash<QString, int> roles;
        collectBoardText(window->contentItem(), window, grab, &roles, &problems);
        requireRoles(roles, required, &problems);
    };

    backend.applyStatus(R"({
        "summary":"1 of 4 providers failing, 1 slower than usual",
        "preference":{"version":1,"provider":"anthropic","from":"openai","reason":"Codex is failing."},
        "providers":[
            {"id":"openai","name":"Codex","state":"failing","pill":"Failing","maker":"OpenAI","model":"gpt-5.5","sentence":"All 3 calls failed.","hint":"Claude is working normally.","status":"OpenAI status: degraded since 8:05.","metrics":{"calls":3,"errorRate":"100%","median":null,"slow":null,"lastSeen":"just now","severity":{"errorRate":"urgent","slow":null}},"role":"implementation & tests","useNext":false,"headroom":{"level":"degraded","quota":{"window":"weekly","leftPercent":60,"stale":false}},"switchTo":[{"id":"anthropic","name":"Claude"}]},
            {"id":"xai","name":"Grok","state":"slower","pill":"Slower than usual","sentence":"Slow replies take 2.1 s, normally 1.0 s.","metrics":{"calls":5,"errorRate":"0%","median":"2.1 s","slow":"2.1 s","lastSeen":"just now","severity":{"errorRate":null,"slow":"warning"}},"role":"security & review","useNext":false,"headroom":{"level":"degraded","quota":null},"recommend":{"id":"anthropic","name":"Claude","headroom":{"level":"low","quota":{"window":"weekly","leftPercent":12,"stale":false}},"reason":"Grok is slower than usual."},"switchTo":[{"id":"anthropic","name":"Claude"}]},
            {"id":"google","name":"Gemini","state":"learning","pill":"Still learning","sentence":"Replies take 0.9 s.","learning":{"text":"Seen 4 of 20 successful calls"},"metrics":{"calls":4,"errorRate":"0%","median":"0.9 s","slow":"0.9 s","lastSeen":null}},
            {"id":"anthropic","name":"Claude","state":"normal","pill":"Normal","sentence":"Replies take 1.0 s, normally 1.0 s.","metrics":{"calls":10,"errorRate":"0%","median":"1.0 s","slow":"1.0 s","lastSeen":"just now"},"role":"UI & architecture","useNext":true,"headroom":{"level":"low","quota":{"window":"weekly","leftPercent":12,"stale":false}}},
            {"id":"mistral","name":"Mistral","maker":"Mistral","state":"idle","pill":"Idle","sentence":"No calls in the last 15 minutes.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":"2 d ago"},"useNext":true,"headroom":{"level":"underused","quota":{"window":"monthly","leftPercent":75,"stale":true}}},
            {"id":"cohere","name":"Cohere","maker":"Cohere","state":"notReporting","pill":"Not reporting","sentence":"No calls in the last 7 days.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":null}}
        ]
    })");
    for (int i = 0; i < 40 && items(window->contentItem(), "providerCard").size() < 6; ++i)
        QTest::qWait(25);
    check({"summary", "preference", "window15m", "window1h", "window1d", "boardTab", "usageTab", "sessionsTab",
           "refreshButton", "clearPreference", "providerName", "providerSubtitle", "providerPill", "providerSentence",
           "providerLearning", "providerStatus", "providerHint", "providerCalls", "providerErrorRate", "providerMedian",
           "providerSlow", "providerLastSeen", "metricLabel", "providerInitial", "switchProvider",
           "providerRole", "providerHeadroom", "providerRecommend", "useNext", "newTask"});
    QSet<QString> useNextLooks;
    for (auto *button : items(window->contentItem(), "useNext")) {
        if (!onScreen(button, window))
            problems << name + " a Use next button is off screen, so its contrast went unchecked";
        useNextLooks << (button->property("accented").toBool() ? "selected" : button->isEnabled() ? "ready" : "blocked");
    }
    if (useNextLooks != QSet<QString>{"selected", "ready", "blocked"})
        problems << name + " does not show Use next selected, ready and blocked";
    for (const QString &label : {QString("Calls"), QString("Error rate"), QString("Typical reply"), QString("Slow replies"),
                                  QString("Last seen")}) {
        bool found = false;
        for (auto *metric : items(window->contentItem(), "metricLabel"))
            if (metric->isVisible() && metric->property("text").toString() == label)
                found = true;
        if (!found)
            problems << name + " missing metric " + label;
    }
    for (const QString &pill : {QString("Failing"), QString("Slower than usual"), QString("Still learning"), QString("Normal"),
                                QString("Idle"), QString("Not reporting")}) {
        bool found = false;
        for (auto *badge : items(window->contentItem(), "providerPill"))
            if (badge->isVisible() && badge->property("text").toString() == pill)
                found = true;
        if (!found)
            problems << name + " missing pill " + pill;
    }
    for (auto *rail : items(window->contentItem(), "providerRail")) {
        const QColor color = rail->property("color").value<QColor>();
        const QString id = rail->property("providerId").toString();
        if (color != theme.vendorMark(id))
            problems << name + " rail " + id + " is " + color.name() + " not " + theme.vendorMark(id).name();
        if (contrastRatio(color, theme.background()) < 3.0)
            problems << name + " rail " + id + " is under 3:1";
    }
    for (const QString &controlName : {QString("boardTab"), QString("window15m"), QString("refreshButton"), QString("window1h"),
                                        QString("clearPreference"), QString("switchProvider")}) {
        auto *control = item(window->contentItem(), controlName);
        if (!control)
            continue;
        const bool selected = control->property("accented").toBool() || control->property("checked").toBool();
        auto *inkItem = control->property("contentItem").value<QQuickItem *>();
        auto *fillItem = control->property("background").value<QQuickItem *>();
        if (!inkItem || !fillItem) {
            problems << name + " " + controlName + " has no fill";
            continue;
        }
        if (inkItem->property("color").value<QColor>() != theme.controlInk(selected)
            || fillItem->property("color").value<QColor>() != theme.controlFill(selected))
            problems << name + " " + controlName + (selected ? " selected" : " idle") + " left the palette pair";
    }

    auto *switchButton = item(window->contentItem(), "switchProvider");
    if (!switchButton || !QMetaObject::invokeMethod(switchButton, "clicked"))
        problems << name + " could not open confirm";
    else {
        for (int i = 0; i < 40 && (!item(window->contentItem(), "confirmSwitch") || !item(window->contentItem(), "confirmSwitch")->isVisible()); ++i)
            QTest::qWait(25);
        check({"confirmSwitchLabel", "confirmSwitch", "cancelSwitch"});
        auto *confirm = item(window->contentItem(), "confirmSwitch");
        if (!confirm || !QMetaObject::invokeMethod(confirm, "clicked"))
            problems << name + " could not confirm";
        else {
            for (int i = 0; i < 50 && backend.preferenceError().isEmpty(); ++i)
                QTest::qWait(20);
            check({"preferenceError"});
        }
    }

    backend.applyStatus(R"({"summary":"Nothing reporting","providers":[]})");
    for (int i = 0; i < 40 && (!item(window->contentItem(), "empty") || !item(window->contentItem(), "empty")->isVisible()); ++i)
        QTest::qWait(25);
    check({"empty", "summary"});

    backend.applyStatus("{");
    for (int i = 0; i < 40 && (!item(window->contentItem(), "error") || !item(window->contentItem(), "error")->isVisible()); ++i)
        QTest::qWait(25);
    check({"error", "detail"});

    if (!warnings.isEmpty())
        problems << name + " qml: " + warnings.join(" | ");
    if (!problems.isEmpty())
        problems.prepend(name);
    return problems;
}

// The fixture's semantic colors go back into the Omarchy keys Theme reads.
QByteArray omarchyColorsToml(const QJsonObject &theme) {
    const QList<QPair<QString, QString>> keys{
        {"background", "background"}, {"foreground", "foreground"}, {"accent", "accent"},
        {"selection_background", "muted"}, {"color1", "red"}, {"color2", "green"}, {"color3", "yellow"},
        {"color4", "accent"}, {"color7", "foreground"}, {"color8", "muted"}};
    QString toml = "mode = \"" + theme.value("mode").toString() + "\"\n";
    for (const auto &key : keys)
        toml += key.first + " = \"" + theme.value(key.second).toString() + "\"\n";
    return toml.toUtf8();
}

QByteArray fleetPayload() {
    return R"({
        "at":"2026-12-18T10:00:00.000Z","window":"15m","demo":false,
        "title":"Fleet","summary":"1 of 4 providers failing, 1 slower than usual",
        "state":"failing","severity":"urgent","dot":{"color":"urgent","hollow":false},
        "totals":{"calls":22,"errors":3},
        "providers":[
            {"id":"openai","name":"Codex","maker":"OpenAI","model":"gpt-5.5","state":"failing","pill":"Failing",
             "dot":{"color":"urgent","hollow":false},"sentence":"All 3 calls failed.","hint":null,
             "status":"OpenAI status: degraded since 8:05.","learning":null,"activeSessions":1,
             "metrics":{"calls":3,"errorRate":"100%","median":null,"slow":null,"lastSeen":"just now","severity":{"errorRate":"urgent","slow":null}}},
            {"id":"xai","name":"Grok","maker":"xAI","model":"grok-4","state":"slower","pill":"Slower than usual",
             "dot":{"color":"warning","hollow":false},"sentence":"Slow replies take 2.1 s, normally 1.0 s.",
             "status":null,"learning":null,"activeSessions":0,
             "metrics":{"calls":5,"errorRate":"0%","median":"2.1 s","slow":"2.1 s","lastSeen":"just now","severity":{"errorRate":null,"slow":"warning"}}},
            {"id":"google","name":"Gemini","maker":"Google","model":"gemini-3","state":"learning","pill":"Still learning",
             "dot":{"color":"foreground","hollow":true},"sentence":"Replies take 0.9 s.","status":null,"learning":null,
             "activeSessions":0,
             "metrics":{"calls":4,"errorRate":"0%","median":"0.9 s","slow":"0.9 s","lastSeen":null}},
            {"id":"anthropic","name":"Claude","maker":"Anthropic","model":"claude-haiku-5-5","state":"normal","pill":"Normal",
             "dot":{"color":"good","hollow":false},"sentence":"Replies take 1.0 s, normally 1.0 s.","status":null,
             "learning":null,"activeSessions":1,
             "metrics":{"calls":10,"errorRate":"0%","median":"1.0 s","slow":"1.0 s","lastSeen":"just now"}}
        ],
        "sessions":{"counts":{"running":1,"stuck":1,"finished":3,"failed":1},"activeCount":2,"active":[
            {"id":"anthropic:s1","provider":"anthropic","providerName":"Claude","model":"claude-haiku-5-5",
             "status":"running","startMs":1786014000000,"lastActivityMs":1786014060000,"callCount":2,"errorCount":0},
            {"id":"openai:s2","provider":"openai","providerName":"Codex","model":"gpt-5.5",
             "status":"stuck","startMs":1786013000000,"lastActivityMs":1786013100000,"callCount":3,"errorCount":1}
        ]},
        "activity":[
            {"atMs":1786014060000,"provider":"openai","providerName":"Codex","model":"gpt-5.5","ok":false,
             "durationMs":1200,"ttftMs":null,"canary":false},
            {"atMs":1786014050000,"provider":"anthropic","providerName":"Claude","model":"claude-haiku-5-5","ok":true,
             "durationMs":null,"ttftMs":null,"canary":true}
        ]
    })";
}

// Codex is failing, Claude is near its quota, Grok is idle with room and Gemini is silent.
QByteArray routingStatusPayload() {
    return R"({
        "summary":"1 of 4 providers failing",
        "providers":[
            {"id":"openai","name":"Codex","maker":"OpenAI","state":"failing","pill":"Failing","sentence":"All 3 calls failed.","hint":"Claude is working normally.","role":"implementation & tests","useNext":false,
             "headroom":{"level":"degraded","quota":{"window":"session","usedPercent":40,"leftPercent":60,"stale":false}},
             "recommend":{"id":"xai","name":"Grok","reason":"Codex is failing; Grok is idle.","headroom":{"level":"underused","quota":{"window":"monthly","usedPercent":25,"leftPercent":75,"stale":true}}},
             "switchTo":[{"id":"anthropic","name":"Claude"}]},
            {"id":"anthropic","name":"Claude","maker":"Anthropic","state":"normal","pill":"Normal","sentence":"No failures.","role":"UI & architecture","useNext":true,
             "headroom":{"level":"low","quota":{"window":"weekly","usedPercent":88,"leftPercent":12,"stale":false}},
             "recommend":{"id":"xai","name":"Grok","reason":"Claude has 12% of its weekly quota left; Grok is idle.","headroom":{"level":"underused","quota":{"window":"monthly","usedPercent":25,"leftPercent":75,"stale":true}}},
             "switchTo":[]},
            {"id":"xai","name":"Grok","maker":"xAI","state":"idle","pill":"Idle","sentence":"No calls in the last 15 minutes.","role":"security & review","useNext":true,
             "headroom":{"level":"underused","quota":{"window":"monthly","usedPercent":25,"leftPercent":75,"stale":true}},"recommend":null,"switchTo":[]},
            {"id":"google","name":"Gemini","maker":"Google","state":"notReporting","pill":"Not reporting","sentence":"No calls in the last 7 days.","role":"large-context research","useNext":false,
             "headroom":{"level":"unknown","quota":null},"recommend":null,"switchTo":[]}
        ]
    })";
}

// Codex has calls in the last 7 days but none in the window, so it is Idle. Gemini has none in 7 days, so it is Not reporting.
QByteArray idleStatusPayload() {
    return R"({
        "summary":"0 of 2 providers normal, 1 idle, 1 not reporting",
        "providers":[
            {"id":"openai","name":"Codex","maker":"OpenAI","model":"gpt-5.5","state":"idle","pill":"Idle","sentence":"No calls in the last 15 minutes.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":"2 d ago"}},
            {"id":"google","name":"Gemini","maker":"Google","state":"notReporting","pill":"Not reporting","sentence":"No calls in the last 7 days.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":null}}
        ]
    })";
}

QByteArray fleetIdlePayload() {
    return R"({
        "at":"2026-12-18T10:00:00.000Z","window":"15m","demo":false,
        "title":"Fleet","summary":"0 of 2 providers normal, 1 idle, 1 not reporting",
        "state":"idle","severity":null,"dot":{"color":"muted","hollow":false},
        "totals":{"calls":0,"errors":0},
        "providers":[
            {"id":"openai","name":"Codex","maker":"OpenAI","model":"gpt-5.5","state":"idle","pill":"Idle",
             "dot":{"color":"muted","hollow":false},"sentence":"No calls in the last 15 minutes.","hint":null,
             "status":null,"learning":null,"activeSessions":0,
             "metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":"2 d ago"}},
            {"id":"google","name":"Gemini","maker":"Google","model":"","state":"notReporting","pill":"Not reporting",
             "dot":{"color":"muted","hollow":false},"sentence":"No calls in the last 7 days.","hint":null,
             "status":null,"learning":null,"activeSessions":0,
             "metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":null}}
        ],
        "sessions":{"counts":{"running":0,"stuck":0,"finished":0,"failed":0},"activeCount":0,"active":[]},
        "activity":[]
    })";
}

// A replay as `tracefleet-health replay` answers it, around the given fleet map.
QByteArray replayPayload(const QByteArray &fleet, int count, int cursor) {
    QJsonObject range;
    range.insert("from", QJsonValue::Null);
    range.insert("to", QJsonValue::Null);
    range.insert("count", count);
    range.insert("firstAt", "2026-12-18T09:50:00.000Z");
    range.insert("lastAt", "2026-12-18T10:00:00.000Z");
    QJsonObject incident;
    incident.insert("name", "flight-1.json");
    incident.insert("reason", "error_spike");
    incident.insert("frozenAt", "2026-12-18T10:00:00.000Z");
    incident.insert("calls", 4);
    incident.insert("fromAt", "2026-12-18T09:50:00.000Z");
    incident.insert("toAt", "2026-12-18T10:00:00.000Z");
    QJsonObject object;
    object.insert("source", QJsonObject{{"store", "/tmp/calls.jsonl"}, {"demo", false}});
    object.insert("range", range);
    object.insert("cursor", cursor);
    object.insert("at", "2026-12-18T09:55:00.000Z");
    object.insert("window", "15m");
    object.insert("incident", QJsonValue::Null);
    object.insert("incidents", QJsonArray{incident});
    object.insert("fleet", fleet.isEmpty() ? QJsonValue::Null : QJsonValue(QJsonDocument::fromJson(fleet).object()));
    return QJsonDocument(object).toJson(QJsonDocument::Compact);
}

bool effectivelyVisible(QQuickItem *item) {
    for (QQuickItem *cursor = item; cursor; cursor = cursor->parentItem())
        if (!cursor->isVisible())
            return false;
    return true;
}

QStringList logLines(const QString &path) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly))
        return {};
    return QString::fromUtf8(file.readAll()).split('\n', Qt::SkipEmptyParts);
}

// Every fleet and replay text on a 24-theme page. Like the board check, it
// grabs the window and samples the pixels under each text, so a Matte Black
// yellow or a light theme's red is caught where it is painted.
QStringList fleetContrastProblems(const QString &name, const QByteArray &toml) {
    QStringList problems;
    QTemporaryDir dir;
    if (!dir.isValid())
        return {"theme dir"};
    if (!toml.isEmpty()) {
        if (!QDir(dir.path()).mkpath("theme") || !write(dir.path() + "/theme/colors.toml", toml))
            return {name + " theme file"};
    }
    Translator translator(dir.path() + "/language");
    Theme theme(dir.path());
    Backend backend;
    QQmlApplicationEngine engine;
    QStringList warnings;
    QObject::connect(&engine, &QQmlEngine::warnings, &engine, [&](const QList<QQmlError> &errors) {
        for (const auto &error : errors)
            warnings << error.toString();
    });
    engine.rootContext()->setContextProperty("translator", &translator);
    engine.rootContext()->setContextProperty("theme", &theme);
    engine.rootContext()->setContextProperty("backend", &backend);
    engine.rootContext()->setContextProperty("preferences", defaultPreferences());
    engine.load(QUrl("qrc:/Main.qml"));
    auto *window = engine.rootObjects().isEmpty() ? nullptr : qobject_cast<QQuickWindow *>(engine.rootObjects().first());
    if (!window)
        return {name + " window"};
    window->resize(960, 1500);
    if (!QTest::qWaitForWindowExposed(window))
        return {name + " not exposed"};

    const auto check = [&](const QStringList &required) {
        QTest::qWait(30);
        const QImage grab = window->grabWindow();
        QHash<QString, int> roles;
        collectBoardText(window->contentItem(), window, grab, &roles, &problems);
        requireRoles(roles, required, &problems);
    };

    backend.setPage("fleet");
    backend.applyFleet(fleetPayload());
    for (int i = 0; i < 40 && items(window->contentItem(), "fleetProvider").size() < 4; ++i)
        QTest::qWait(25);
    check({"fleetSummary", "fleetProviderName", "fleetPill", "fleetSentence", "fleetStatus", "fleetMetricLabel",
           "fleetMetricValue", "fleetSessionsHeading", "fleetSessionStatus", "fleetSessionName", "fleetSessionStarted",
           "fleetSessionCalls", "fleetActivityHeading", "fleetActivityTime", "fleetActivityName", "fleetActivityOutcome",
           "fleetActivityDuration", "fleetActivityCanary"});
    for (auto *rail : items(window->contentItem(), "fleetRail")) {
        const QString id = rail->property("providerId").toString();
        const QColor color = rail->property("color").value<QColor>();
        if (color != theme.vendorMark(id))
            problems << name + " fleet rail " + id + " is " + color.name() + " not " + theme.vendorMark(id).name();
        if (contrastRatio(color, theme.background()) < 3.0)
            problems << name + " fleet rail " + id + " is under 3:1";
    }
    for (const QString &pill : {QString("Failing"), QString("Slower than usual"), QString("Still learning"), QString("Normal")}) {
        bool found = false;
        for (auto *badge : items(window->contentItem(), "fleetPill"))
            if (effectivelyVisible(badge) && badge->property("text").toString() == pill)
                found = true;
        if (!found)
            problems << name + " missing fleet pill " + pill;
    }

    backend.applyFleet(fleetIdlePayload());
    for (int i = 0; i < 40 && items(window->contentItem(), "fleetProvider").size() < 2; ++i)
        QTest::qWait(25);
    check({"fleetSummary", "fleetProviderName", "fleetPill", "fleetSentence", "fleetMetricLabel", "fleetMetricValue"});
    for (const QString &pill : {QString("Idle"), QString("Not reporting")}) {
        bool found = false;
        for (auto *badge : items(window->contentItem(), "fleetPill"))
            if (effectivelyVisible(badge) && badge->property("text").toString() == pill)
                found = true;
        if (!found)
            problems << name + " missing fleet pill " + pill;
    }

    backend.applyFleet(R"({"summary":"Nothing reporting","providers":[],"sessions":{"active":[]},"activity":[]})");
    for (int i = 0; i < 40 && (!item(window->contentItem(), "fleetNoProviders") || !effectivelyVisible(item(window->contentItem(), "fleetNoProviders"))); ++i)
        QTest::qWait(25);
    check({"fleetSummary", "fleetNoProviders", "fleetSessionsEmpty", "fleetActivityEmpty"});

    backend.applyFleet("{");
    for (int i = 0; i < 40 && (!item(window->contentItem(), "fleetError") || !effectivelyVisible(item(window->contentItem(), "fleetError"))); ++i)
        QTest::qWait(25);
    check({"fleetError", "fleetDetail"});

    backend.setPage("replay");
    backend.applyReplay(replayPayload(fleetPayload(), 5, 3));
    for (int i = 0; i < 40 && (!item(window->contentItem(), "replayPosition") || !effectivelyVisible(item(window->contentItem(), "replayPosition"))); ++i)
        QTest::qWait(25);
    check({"replayPosition", "fleetSummary", "fleetProviderName", "fleetPill", "fleetSentence", "fleetSessionStatus",
           "fleetActivityOutcome"});

    backend.applyReplay(replayPayload({}, 0, 0));
    for (int i = 0; i < 40 && (!item(window->contentItem(), "fleetEmpty") || !effectivelyVisible(item(window->contentItem(), "fleetEmpty"))); ++i)
        QTest::qWait(25);
    check({"replayPosition", "fleetEmpty"});

    backend.applyReplay("{");
    for (int i = 0; i < 40 && (!item(window->contentItem(), "replayError") || !effectivelyVisible(item(window->contentItem(), "replayError"))); ++i)
        QTest::qWait(25);
    check({"replayError", "replayDetail"});

    if (!warnings.isEmpty())
        problems << name + " qml: " + warnings.join(" | ");
    if (!problems.isEmpty())
        problems.prepend(name);
    return problems;
}

// A stand-in tracefleet-health that logs its arguments and never answers, so no
// reload lands and the usage on screen stays where the test put it.
QString stallingHealth(const QString &directory) {
    const QString script = directory + "/tracefleet-health";
    write(script, "#!/bin/bash\necho \"$*\" >> '" + directory.toUtf8() + "/calls'\nexec sleep 30\n");
    QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return script;
}

// The usage answer behind the picker tests. Bar one holds a single session.
// Bar two holds three sessions whose cost order differs from their token
// order. Bar three has calls but no session, so it covers no session.
QByteArray sessionUsage(const QString &range = "24h", const QString &provider = "all") {
    return QString(R"({
        "range":"%1","providerFilter":"%2","sessionCount":4,
        "totals":{"uncachedInput":21,"cachedInput":0,"cacheCreation":0,"output":0,"processed":21},
        "totalCost":{"kind":"priced","usd":1.06},
        "unpricedTokens":0,"cacheSavingsUsd":0,
        "vendors":[
            {"provider":"anthropic","iconId":"claude","sessions":3,"tokens":{"processed":12},"cost":{"kind":"priced","usd":1.01},"costPresentation":{"primaryKind":"api","usd":1.01},"share":0.57,"costShare":0.95},
            {"provider":"google","iconId":"gemini","sessions":1,"tokens":{"processed":9},"cost":{"kind":"priced","usd":0.05},"costPresentation":{"primaryKind":"api","usd":0.05},"share":0.43,"costShare":0.05}
        ],
        "series":[
            {"startMs":1765992000000,"byProvider":{"anthropic":{"tokens":2,"costUsd":0.2}},
             "sessions":[{"id":"anthropic:solo","provider":"anthropic","model":"model-solo","costUsd":0.2,"tokens":2,"calls":1,"startMs":1765992000000,"lastMs":1765992300000}]},
            {"startMs":1765995600000,"byProvider":{"anthropic":{"tokens":7,"costUsd":0.8},"google":{"tokens":9,"costUsd":0.05}},
             "sessions":[
                {"id":"anthropic:pricey","provider":"anthropic","model":"model-pricey","costUsd":0.5,"tokens":2,"calls":1,"startMs":1765995600000,"lastMs":1765995700000},
                {"id":"anthropic:mid","provider":"anthropic","model":"model-mid","costUsd":0.3,"tokens":5,"calls":2,"startMs":1765995800000,"lastMs":1765996000000},
                {"id":"google:cheap","provider":"google","model":"model-cheap","costUsd":0.05,"tokens":9,"calls":3,"startMs":1765995900000,"lastMs":1765996100000}]},
            {"startMs":1765998000000,"byProvider":{"anthropic":{"tokens":3,"costUsd":0.01}},"sessions":[]}
        ],
        "byType":{"input":{"tokens":21,"costUsd":1.06},"cacheRead":{"tokens":0,"costUsd":0},"cacheWrite":{"tokens":0,"costUsd":0},"output":{"tokens":0,"costUsd":0}},
        "breakdown":[],"limits":[]
    })")
        .arg(range, provider)
        .toUtf8();
}

// The real Main.qml, shown and active. QML warnings land in `warnings`.
QQuickWindow *showMain(QQmlApplicationEngine *engine, Translator *translator, Theme *theme, Backend *backend,
                       QStringList *warnings, Preferences *preferences = nullptr) {
    QObject::connect(engine, &QQmlEngine::warnings, engine, [warnings](const QList<QQmlError> &errors) {
        for (const auto &error : errors)
            warnings->append(error.toString());
    });
    engine->rootContext()->setContextProperty("translator", translator);
    engine->rootContext()->setContextProperty("theme", theme);
    engine->rootContext()->setContextProperty("backend", backend);
    engine->rootContext()->setContextProperty("preferences", preferences ? preferences : defaultPreferences());
    engine->load(QUrl("qrc:/Main.qml"));
    auto *window = engine->rootObjects().isEmpty() ? nullptr : qobject_cast<QQuickWindow *>(engine->rootObjects().first());
    if (!window || !QTest::qWaitForWindowExposed(window))
        return nullptr;
    window->requestActivate();
    QTest::qWaitForWindowActive(window);
    return window;
}

QStringList shownTexts(QQuickWindow *window, const QString &name) {
    QStringList texts;
    for (auto *found : items(window->contentItem(), name))
        if (effectivelyVisible(found))
            texts << found->property("text").toString();
    return texts;
}

QQuickItem *useNextButton(QQuickWindow *window, const QString &provider) {
    for (auto *button : items(window->contentItem(), "useNext"))
        if (button->property("providerId").toString() == provider)
            return button;
    return nullptr;
}

QPoint centerOf(QQuickItem *item) {
    return item->mapToScene(QPointF(item->width() / 2, item->height() / 2)).toPoint();
}

// The picker is a Popup, so it is found by name rather than as an item.
QObject *usagePicker(QQuickWindow *window) {
    return window->findChild<QObject *>("usageSessionPicker");
}

// `visible` flips as soon as the popup opens, while `opened` waits for the enter transition.
bool pickerOpen(QQuickWindow *window) {
    QObject *picker = usagePicker(window);
    return picker && picker->property("visible").toBool();
}

// The picker's rows from the top down, as the user reads them.
QList<QQuickItem *> pickerRows(QQuickWindow *window) {
    QList<QQuickItem *> rows = items(window->contentItem(), "usageSessionPickerRow");
    std::sort(rows.begin(), rows.end(), [](QQuickItem *a, QQuickItem *b) {
        return a->mapToScene(QPointF()).y() < b->mapToScene(QPointF()).y();
    });
    return rows;
}

// The model text of each row, which names the session in the fixture.
QStringList pickerModels(QQuickWindow *window) {
    QStringList models;
    for (auto *row : pickerRows(window))
        models << item(row, "usageSessionPickerModel")->property("text").toString();
    return models;
}

void settlePopup(QObject *popup) {
    for (int i = 0; i < 40 && popup && popup->property("opacity").toDouble() < 0.99; ++i)
        QTest::qWait(25);
}

// The chart's bars, once the usage page has laid them out.
QList<QQuickItem *> usageBars(QQuickWindow *window) {
    return items(window->contentItem(), "usageBar");
}

// The usage page starts at a stale height and the plot widens once the layout
// settles, so clicks must wait for the settled width.
bool usagePlotSettled(QQuickWindow *window) {
    const auto plots = items(window->contentItem(), "usagePlot");
    return !plots.isEmpty() && plots.first()->width() > 100 && usageBars(window).size() == 3;
}

// Every picker text, and the highlighted row, must clear 4.5:1 on what it paints on.
QStringList usagePickerContrastProblems(const QString &name, const QByteArray &toml) {
    QStringList problems;
    QTemporaryDir dir;
    if (!dir.isValid())
        return {"theme dir"};
    if (!toml.isEmpty()) {
        if (!QDir(dir.path()).mkpath("theme") || !write(dir.path() + "/theme/colors.toml", toml))
            return {name + " theme file"};
    }
    Translator translator(dir.path() + "/language");
    Theme theme(dir.path());
    Backend backend;
    QQmlApplicationEngine engine;
    QStringList warnings;
    auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
    if (!window)
        return {name + " window"};
    window->resize(960, 1500);
    if (!QTest::qWaitForWindowExposed(window))
        return {name + " not exposed"};

    backend.setPage("usage");
    backend.applyUsage(sessionUsage());
    for (int i = 0; i < 40 && !usagePlotSettled(window); ++i)
        QTest::qWait(25);
    QTest::qWait(100);
    auto bars = usageBars(window);
    if (bars.size() < 3)
        return {name + " no bars"};
    QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(bars.at(1)));
    QObject *picker = usagePicker(window);
    if (!picker || !pickerOpen(window))
        return {name + " picker did not open"};
    settlePopup(picker);

    const auto check = [&](const QStringList &required) {
        QTest::qWait(30);
        const QImage grab = window->grabWindow();
        QHash<QString, int> roles;
        collectBoardText(picker->property("contentItem").value<QQuickItem *>(), window, grab, &roles, &problems);
        requireRoles(roles, required, &problems);
    };
    const QStringList required{"usageSessionPickerTitle", "usageSessionPickerName", "usageSessionPickerModel",
                               "usageSessionPickerAmount", "usageSessionPickerTime"};
    check(required);
    QTest::keyClick(window, Qt::Key_Down);
    check(required);
    QTest::keyClick(window, Qt::Key_Escape);
    for (int i = 0; i < 40 && pickerOpen(window); ++i)
        QTest::qWait(25);
    if (pickerOpen(window))
        problems << name + " picker stayed open on Escape";

    if (!warnings.isEmpty())
        problems << name + " qml: " + warnings.join(" | ");
    if (!problems.isEmpty())
        problems.prepend(name);
    return problems;
}

// The Sessions filter menus, found by the objectNames Main.qml gives them. The
// popup is named after its button, and its rows after the button too.
bool filterOpen(QQuickWindow *window, const QString &name) {
    QObject *menu = window->findChild<QObject *>(name + QStringLiteral("Menu"));
    return menu && menu->property("visible").toBool();
}

// A menu's rows from the top down. They exist while the popup is closed too.
QList<QQuickItem *> filterRows(QQuickWindow *window, const QString &name) {
    QList<QQuickItem *> rows = items(window->contentItem(), name + QStringLiteral("Row"));
    std::sort(rows.begin(), rows.end(), [](QQuickItem *a, QQuickItem *b) {
        return a->mapToScene(QPointF()).y() < b->mapToScene(QPointF()).y();
    });
    return rows;
}

QString filterRowLabel(QQuickItem *row) {
    return item(row, row->objectName() + QStringLiteral("Text"))->property("text").toString();
}

QString filterLabel(QQuickWindow *window, const QString &name) {
    return item(window->contentItem(), name)->property("text").toString();
}

// Every text on a filter button and on its open popup, the highlighted row
// included, must clear 4.5:1 on the surface it paints on.
QStringList filterMenuContrastProblems(const QString &name, const QByteArray &toml) {
    QStringList problems;
    QTemporaryDir dir;
    if (!dir.isValid())
        return {"theme dir"};
    if (!toml.isEmpty()) {
        if (!QDir(dir.path()).mkpath("theme") || !write(dir.path() + "/theme/colors.toml", toml))
            return {name + " theme file"};
    }
    Translator translator(dir.path() + "/language");
    Theme theme(dir.path());
    Backend backend;
    QQmlApplicationEngine engine;
    QStringList warnings;
    auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
    if (!window)
        return {name + " window"};
    window->resize(960, 1500);
    if (!QTest::qWaitForWindowExposed(window))
        return {name + " not exposed"};

    backend.setPage("sessions");
    backend.toggleSessionsProvider("anthropic");
    backend.toggleSessionsProvider("openai");
    backend.toggleSessionsStatus("running");
    backend.toggleSessionsStatus("stuck");
    auto *provider = item(window->contentItem(), "sessionsVendorFilter");
    auto *status = item(window->contentItem(), "sessionsStatusFilter");
    if (!provider || !status)
        return {name + " filters missing"};

    QHash<QString, int> roles;
    const auto check = [&](QQuickItem *from, const QString &required) {
        QTest::qWait(30);
        const QImage grab = window->grabWindow();
        collectBoardText(from, window, grab, &roles, &problems);
        if (!roles.contains(required))
            problems << "missing " + required;
    };
    check(provider, QStringLiteral("sessionsVendorFilter"));
    check(status, QStringLiteral("sessionsStatusFilter"));

    const auto openAndCheck = [&](QQuickItem *button, const QString &buttonName) {
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(button));
        if (!filterOpen(window, buttonName))
            return false;
        QObject *menu = window->findChild<QObject *>(buttonName + QStringLiteral("Menu"));
        settlePopup(menu);
        QTest::keyClick(window, Qt::Key_Down);
        check(menu->property("contentItem").value<QQuickItem *>(), buttonName + QStringLiteral("RowText"));
        QTest::keyClick(window, Qt::Key_Escape);
        for (int i = 0; i < 40 && filterOpen(window, buttonName); ++i)
            QTest::qWait(25);
        if (filterOpen(window, buttonName))
            problems << name + " " + buttonName + " stayed open on Escape";
        return true;
    };
    if (!openAndCheck(provider, QStringLiteral("sessionsVendorFilter")))
        problems << name + " provider menu did not open";
    if (!openAndCheck(status, QStringLiteral("sessionsStatusFilter")))
        problems << name + " status menu did not open";

    if (!warnings.isEmpty())
        problems << name + " qml: " + warnings.join(" | ");
    if (!problems.isEmpty())
        problems.prepend(name);
    return problems;
}


QByteArray taskProjectsPayload(const QByteArray &problem = "null") {
    return R"({"projects":[{"id":"p1","title":"tracefleet","path":"/work/tracefleet"},{"id":"p2","title":"recipes","path":"/work/recipes"}],"problem":)"
        + problem
        + R"(,"providers":{"anthropic":{"instance":"claudeAgent","model":"claude-opus-5-5"},"openai":{"instance":"codex","model":"gpt-6.3-astra"},"google":{"instance":"antigravity","model":"gemini-4-carbon"},"xai":{"instance":"cursor","model":"default"}}})";
}

// A health CLI that lists two projects, logs each command line, and keeps the
// prompt it reads. `launch` is the script's answer to t3-launch.
QString taskHealth(const QString &directory, const QByteArray &launch) {
    const QString script = directory + "/health";
    const QByteArray folder = directory.toUtf8();
    write(directory + "/projects.json", taskProjectsPayload());
    write(script, "#!/bin/bash\necho \"$*\" >> '" + folder + "/log'\ncase \"$1\" in\nt3-projects) cat '" + folder
                      + "/projects.json' ;;\nt3-launch) cat > '" + folder + "/prompt'\n" + launch + " ;;\n*) exit 1 ;;\nesac\n");
    QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return script;
}

QByteArray fileText(const QString &path) {
    QFile file(path);
    return file.open(QIODevice::ReadOnly) ? file.readAll() : QByteArray();
}

QQuickItem *newTaskButton(QQuickWindow *window, const QString &provider) {
    for (auto *button : items(window->contentItem(), "newTask"))
        if (button->property("providerId").toString() == provider)
            return button;
    return nullptr;
}

// Everything in the composer. It is a Popup, so its content hangs off the overlay.
QQuickItem *composerContent(QQuickWindow *window) {
    QObject *composer = window->findChild<QObject *>("taskComposer");
    return composer ? composer->property("contentItem").value<QQuickItem *>() : nullptr;
}

QQuickItem *composerItem(QQuickWindow *window, const QString &name) {
    QQuickItem *content = composerContent(window);
    return content ? item(content, name) : nullptr;
}

bool composerOpen(QQuickWindow *window) {
    QObject *composer = window->findChild<QObject *>("taskComposer");
    return composer && composer->property("visible").toBool();
}

QString composerText(QQuickWindow *window, const QString &name) {
    QQuickItem *found = composerItem(window, name);
    return found && effectivelyVisible(found) ? found->property("text").toString() : QString();
}

struct UrlCatcher : QObject {
    Q_OBJECT
public:
    QList<QUrl> opened;
    UrlCatcher() { QDesktopServices::setUrlHandler("http", this, "open"); }
    ~UrlCatcher() override { QDesktopServices::unsetUrlHandler("http"); }
public slots:
    void open(const QUrl &url) { opened << url; }
};

// Every composer text against the surface behind it, in each state it can show.
QStringList composerContrastProblems(const QString &name, const QByteArray &toml) {
    QStringList problems;
    QTemporaryDir dir;
    if (!toml.isEmpty() && (!QDir(dir.path()).mkpath("theme") || !write(dir.path() + "/theme/colors.toml", toml)))
        return {name + " theme file"};
    RestoreEnv bin("FLEET_HEALTH_BIN", taskHealth(dir.path(), "echo 'No running T3 Code server.' >&2; exit 1").toUtf8());
    Translator translator(dir.path() + "/language");
    Theme theme(dir.path());
    Backend backend;
    QQmlApplicationEngine engine;
    QStringList warnings;
    auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
    if (!window)
        return {name + " window"};
    backend.applyStatus(routingStatusPayload());
    if (!QTest::qWaitFor([&] { return newTaskButton(window, "xai") != nullptr; }))
        return {name + " has no New T3 task button"};
    QMetaObject::invokeMethod(newTaskButton(window, "xai"), "clicked");
    if (!QTest::qWaitFor([&] { return backend.taskPhase() == "ready"; }))
        return {name + " never listed projects"};
    settlePopup(window->findChild<QObject *>("taskComposer"));

    const auto check = [&](const QStringList &required) {
        QTest::qWait(30);
        const QImage grab = window->grabWindow();
        QHash<QString, int> roles;
        collectBoardText(composerContent(window), window, grab, &roles, &problems);
        requireRoles(roles, required, &problems);
    };
    check({"taskTitle", "taskTarget", "taskRole", "taskSafety", "taskProject", "taskProjectPath", "taskPlaceholder", "taskHint",
           "startTask", "closeTask"});

    composerItem(window, "taskPrompt")->setProperty("text", "Fix the flaky test");
    backend.startTask("xai", "p1", "Fix the flaky test");
    if (!QTest::qWaitFor([&] { return backend.taskPhase() == "failed"; }))
        return {name + " never failed"};
    check({"taskPrompt", "taskError", "taskDetail"});

    for (const QByteArray problem : {"noCli", "noData", "unreadable", "noProjects", "stopped", "failed"}) {
        backend.applyTaskProjects(taskProjectsPayload("\"" + problem + "\""));
        check({"taskProblem"});
    }

    QObject *menu = composerItem(window, "taskProject")->property("popup").value<QObject *>();
    QMetaObject::invokeMethod(menu, "open");
    settlePopup(menu);
    QTest::qWait(30);
    const QImage grab = window->grabWindow();
    QHash<QString, int> roles;
    collectBoardText(menu->property("contentItem").value<QQuickItem *>(), window, grab, &roles, &problems);
    requireRoles(roles, {"taskProjectRow"}, &problems);
    QMetaObject::invokeMethod(menu, "close");

    backend.applyTaskThread(R"({"threadId":"t-1","url":"http://127.0.0.1:3773/e/t-1"})");
    check({"taskStarted", "taskThreadId", "openTaskThread", "copyTaskThread", "closeTask"});
    if (!warnings.isEmpty())
        problems << "qml: " + warnings.join(" | ");
    if (!problems.isEmpty())
        problems.prepend(name);
    return problems;
}

QByteArray handoffThreadsPayload(const QByteArray &problem = "null") {
    return R"({"threads":[{"threadId":"t-run","title":"Busy work","project":"recipes","path":"/w/busy","branch":"feat/busy","eligible":false,"blocked":"running"},
        {"threadId":"t-1","title":"Fix the parser","project":"tracefleet","path":"/w/parser","branch":"feat/parser","eligible":true,"blocked":null},
        {"threadId":"t-2","title":"Add a page","project":"recipes","path":"/w/page","branch":"feat/page","eligible":true,"blocked":null}],"problem":)"
        + problem
        + R"(,"providers":{"anthropic":{"instance":"claudeAgent","model":"claude-opus-5-5"},"openai":{"instance":"codex","model":"gpt-6.3-astra"},"google":{"instance":"antigravity","model":"gemini-4-carbon"},"xai":{"instance":"cursor","model":"default"}}})";
}

QByteArray reviewTargetsPayload() {
    return R"({"targets":[{"provider":"anthropic","cli":"claude","available":true},{"provider":"openai","cli":"codex","available":true},
        {"provider":"google","cli":"gemini","available":false},{"provider":"xai","cli":"grok","available":true}],
        "kinds":["diff-review","security-review","second-opinion"],
        "worktrees":[{"path":"/w/busy","title":"Busy work","branch":"feat/busy"},{"path":"/w/repo","title":"recipes","branch":null}],"problem":null})";
}

const QByteArray HANDED_OFF = R"({"threadId":"t-9","link":"http://127.0.0.1:3773/e/t-9","branch":"feat/parser","commitSha":"0123456789abcdef0123","createdCommit":true,"handoffPath":"/state/handoffs/note.md"})";
const QByteArray HANDED_OFF_ELSEWHERE = R"({"threadId":"t-9","link":"https://example.com/t-9"})";
const QByteArray REVIEWED_WITHOUT_BASE = R"({"outputPath":"/state/r.md","output":"Fine.","branch":"feat/busy","uncommittedOnly":true})";
const QByteArray REVIEWED = R"({"outputPath":"/state/delegations/review.md","output":"Looks risky.\n\n1. a.txt:2","branch":"feat/busy","truncated":false})";

// A health CLI for the hand off dialog. `handoff` and `review` are the script's
// answers to t3-handoff and delegate, which read their text on stdin.
QString handoffHealth(const QString &directory, const QByteArray &handoff, const QByteArray &review) {
    const QString script = directory + "/health";
    const QByteArray folder = directory.toUtf8();
    write(directory + "/threads.json", handoffThreadsPayload());
    write(directory + "/targets.json", reviewTargetsPayload());
    write(directory + "/handed.json", HANDED_OFF);
    write(directory + "/reviewed.json", REVIEWED);
    write(script, "#!/bin/bash\ncd '" + folder + "'\ncase \"$1\" in\nt3-threads) cat threads.json ;;\ndelegate-targets) cat targets.json ;;\n"
                      "t3-handoff) printf '%s\\n' \"$*\" >> log; cat > next; " + handoff + " ;;\n"
                      "delegate) printf '%s\\n' \"$*\" >> log; cat > question; " + review + " ;;\n*) exit 1 ;;\nesac\n");
    QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner);
    return script;
}

QQuickItem *passWorkButton(QQuickWindow *window, const QString &provider) {
    for (auto *button : items(window->contentItem(), "passWork"))
        if (button->property("providerId").toString() == provider)
            return button;
    return nullptr;
}

QObject *handoffDialog(QQuickWindow *window) { return window->findChild<QObject *>("handoffDialog"); }

bool handoffOpen(QQuickWindow *window) { return handoffDialog(window) && handoffDialog(window)->property("visible").toBool(); }

QQuickItem *handoffContent(QQuickWindow *window) {
    return handoffDialog(window) ? handoffDialog(window)->property("contentItem").value<QQuickItem *>() : nullptr;
}

QQuickItem *handoffItem(QQuickWindow *window, const QString &name) {
    QQuickItem *content = handoffContent(window);
    return content ? item(content, name) : nullptr;
}

QString handoffText(QQuickWindow *window, const QString &name) {
    QQuickItem *found = handoffItem(window, name);
    return found && effectivelyVisible(found) ? found->property("text").toString() : QString();
}

bool flowsReady(const QList<CommandFlow *> &flows) {
    return QTest::qWaitFor([&] {
        return std::all_of(flows.begin(), flows.end(), [](CommandFlow *flow) { return flow->phase() == "ready"; });
    });
}

// Every text of the hand off dialog against the surface behind it, in each state it can show.
QStringList handoffContrastProblems(const QString &name, const QByteArray &toml) {
    QStringList problems;
    QTemporaryDir dir;
    if (!toml.isEmpty() && (!QDir(dir.path()).mkpath("theme") || !write(dir.path() + "/theme/colors.toml", toml)))
        return {name + " theme file"};
    const QByteArray refuse = "echo 'HEAD is detached.' >&2; exit 1";
    RestoreEnv bin("FLEET_HEALTH_BIN", handoffHealth(dir.path(), refuse, refuse).toUtf8());
    Translator translator(dir.path() + "/language");
    Theme theme(dir.path());
    Backend backend;
    QQmlApplicationEngine engine;
    QStringList warnings;
    auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
    if (!window)
        return {name + " window"};
    backend.applyStatus(routingStatusPayload());
    if (!QTest::qWaitFor([&] { return passWorkButton(window, "xai") != nullptr; }))
        return {name + " has no hand off button"};
    QMetaObject::invokeMethod(passWorkButton(window, "xai"), "clicked");
    if (!flowsReady({backend.handoff(), backend.review()}))
        return {name + " never listed threads"};
    QObject *dialog = handoffDialog(window);
    settlePopup(dialog);

    const auto collect = [&](QQuickItem *from, const QStringList &required) {
        QTest::qWait(30);
        const QImage grab = window->grabWindow();
        QHash<QString, int> roles;
        collectBoardText(from, window, grab, &roles, &problems);
        requireRoles(roles, required, &problems);
    };
    const auto check = [&](const QStringList &required) { collect(handoffContent(window), required); };
    const auto checkMenu = [&](const QString &picker, const QString &row) {
        QObject *menu = handoffItem(window, picker)->property("popup").value<QObject *>();
        QMetaObject::invokeMethod(menu, "open");
        settlePopup(menu);
        collect(menu->property("contentItem").value<QQuickItem *>(), {row});
        QMetaObject::invokeMethod(menu, "close");
    };
    const auto failed = [&](CommandFlow *flow) { return QTest::qWaitFor([&] { return flow->phase() == "failed"; }); };

    check({"handoffTitle", "handoffTab", "reviewTab", "handoffTarget", "handoffRole", "handoffSafety", "handoffThread",
           "handoffThreadLine", "handoffNextHint", "handoffHint", "startHandoff", "closeHandoff"});
    checkMenu("handoffThread", "handoffThreadRow");
    dialog->setProperty("threadId", "t-run");
    check({"handoffThreadLine"});
    backend.handoff()->applyChoices(handoffThreadsPayload("\"stopped\""));
    check({"handoffProblem"});
    backend.startHandoff("t-1", "xai", "next");
    if (!failed(backend.handoff()))
        return {name + " handoff never failed"};
    handoffItem(window, "handoffNext")->setProperty("text", "Finish it");
    check({"handoffError", "handoffDetail", "handoffNext"});
    backend.handoff()->applyResult(HANDED_OFF);
    check({"handoffDone", "handoffThreadId", "handoffCommit", "handoffNotePath", "openHandoffThread", "copyHandoffResult"});

    dialog->setProperty("tab", "review");
    check({"handoffTitle", "handoffTarget", "reviewWorktree", "reviewWorktreeLine", "reviewKind", "reviewQuestionHint"});
    checkMenu("reviewWorktree", "reviewWorktreeRow");
    backend.startReview("xai", "diff-review", "/w/busy", "");
    if (!failed(backend.review()))
        return {name + " review never failed"};
    check({"handoffError", "handoffDetail"});
    backend.review()->applyResult(REVIEWED);
    check({"reviewDone", "reviewOutput", "reviewPath", "copyHandoffResult"});
    backend.review()->applyResult(REVIEWED_WITHOUT_BASE);
    check({"reviewNoBase"});
    backend.review()->applyChoices(reviewTargetsPayload());
    dialog->setProperty("providerId", "google");
    check({"handoffProblem"});
    if (!warnings.isEmpty())
        problems << "qml: " + warnings.join(" | ");
    if (!problems.isEmpty())
        problems.prepend(name);
    return problems;
}
} // namespace

class FleetHealthTests : public QObject {
    Q_OBJECT

private slots:
    void initTestCase() { QQuickStyle::setStyle("Material"); }

    void statusBecomesTheBoard() {
        Backend backend;
        backend.applyStatus(R"({"summary":"All 4 providers normal","providers":[{"name":"Claude","pill":"Normal","sentence":"No calls in the last 7 days."},{"name":"","pill":"Idle"}]})");
        QCOMPARE(backend.summary(), QString("All 4 providers normal"));
        QCOMPARE(backend.error(), QString());
        QCOMPARE(backend.providers().size(), 1);
        QCOMPARE(backend.providers().at(0).toMap().value("name").toString(), QString("Claude"));
        QCOMPARE(backend.providers().at(0).toMap().value("pill").toString(), QString("Normal"));
        QCOMPARE(backend.providers().at(0).toMap().value("state").toString(), QString("normal"));
        QVERIFY(backend.preference().isEmpty());
        QCOMPARE(backend.boardWindow(), QString("15m"));
    }

    void statusKeepsProviderMetrics() {
        Backend backend;
        backend.applyStatus(R"({
            "summary":"1 of 4 providers failing",
            "providers":[{
                "id":"openai","name":"Codex","state":"failing","pill":"Failing",
                "maker":"OpenAI","model":"gpt-5.5","sentence":"All 3 calls failed.",
                "learning":{"text":"Seen 3 of 20 successful calls"},
                "status":"OpenAI status: degraded since 8:05. It is them, not you.",
                "metrics":{"calls":3,"errorRate":"100%","median":null,"slow":null,"lastSeen":"just now","severity":{"errorRate":"urgent","slow":null}}
            },{
                "id":"xai","name":"Grok","pill":"Still learning","sentence":"No calls in the last 15 minutes."
            }]
        })");
        const QVariantMap codex = backend.providers().at(0).toMap();
        QCOMPARE(codex.value("iconId").toString(), QString("codex"));
        QCOMPARE(codex.value("state").toString(), QString("failing"));
        QCOMPARE(codex.value("learningText").toString(), QString("Seen 3 of 20 successful calls"));
        QCOMPARE(codex.value("metrics").toMap().value("present").toBool(), true);
        QCOMPARE(codex.value("metrics").toMap().value("calls").toInt(), 3);
        QCOMPARE(codex.value("metrics").toMap().value("errorRate").toString(), QString("100%"));
        QCOMPARE(codex.value("metrics").toMap().value("median").toString(), QString());
        QCOMPARE(codex.value("metrics").toMap().value("lastSeen").toString(), QString("just now"));
        QCOMPARE(backend.providers().at(1).toMap().value("state").toString(), QString("learning"));
        QCOMPARE(backend.providers().at(1).toMap().value("iconId").toString(), QString("grok"));
        QVERIFY(backend.providers().at(1).toMap().value("metrics").toMap().isEmpty());
    }

    void statusKeepsOnlyKnownMetricSeverities() {
        Backend backend;
        backend.applyStatus(R"({
            "summary":"1 of 1 providers failing",
            "providers":[{
                "id":"openai","name":"Codex","state":"failing","pill":"Failing",
                "metrics":{"calls":3,"errorRate":"100%","median":"1.0 s","slow":"2.0 s","lastSeen":"just now",
                           "severity":{"errorRate":"urgent","slow":"purple","median":"warning"}}
            }]
        })");
        const QVariantMap severity = backend.providers().at(0).toMap().value("metrics").toMap().value("severity").toMap();
        QCOMPARE(severity.value("errorRate").toString(), QString("urgent"));
        QCOMPARE(severity.value("slow").toString(), QString());
        QVERIFY(!severity.contains("median"));
    }

    void statusFromAnotherWindowDoesNotReplaceTheBoard() {
        Backend backend;
        backend.applyStatus(R"({"summary":"keep","window":"15m","providers":[{"name":"Claude","pill":"Normal","sentence":"Quiet."}]})");
        QCOMPARE(backend.summary(), QString("keep"));
        backend.applyStatus(R"({"summary":"drop","window":"1h","providers":[{"name":"Grok","pill":"Failing","sentence":"No."}]})");
        QCOMPARE(backend.summary(), QString("keep"));
        QCOMPARE(backend.providers().at(0).toMap().value("name").toString(), QString("Claude"));
        backend.applyStatus(R"({"summary":"next","providers":[{"name":"Gemini","pill":"Not reporting","sentence":"None."}]})");
        QCOMPARE(backend.summary(), QString("next"));
        QCOMPARE(backend.providers().at(0).toMap().value("state").toString(), QString("notReporting"));
        backend.applyStatus(R"({"summary":"idle","providers":[{"name":"Codex","pill":"Idle","sentence":"None."}]})");
        QCOMPARE(backend.providers().at(0).toMap().value("state").toString(), QString("idle"));
    }

    void boardWindowIsSentToStatusAndSwitch() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        const QString log = dir.filePath("log");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "echo \"$*\" >> '")
                                  + log.toUtf8()
                                  + "'\n"
                                    "if [ \"$1\" = switch ]; then echo '{}'; exit 0; fi\n"
                                    "printf '{\"summary\":\"%s\",\"window\":\"%s\",\"providers\":[]}\\n' \"$3\" \"$3\"\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.setBoardWindow("1d");
        QTRY_COMPARE(backend.summary(), QString("1d"));
        backend.applyStatus(R"({"summary":"stale","window":"15m","providers":[{"name":"Claude","pill":"Normal","sentence":"Quiet."}]})");
        QCOMPARE(backend.summary(), QString("1d"));
        backend.setBoardWindow("2w");
        QCOMPARE(backend.boardWindow(), QString("1d"));
        backend.switchProvider("openai", "xai", "Grok is working normally.");
        QTRY_VERIFY([&]() {
            QFile file(log);
            if (!file.open(QIODevice::ReadOnly))
                return false;
            const QString text = QString::fromUtf8(file.readAll());
            return text.contains("status --window 1d") && text.contains("switch --to xai") && text.contains("--window 1d");
        }());
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void failedStatusForALeftWindowKeepsTheBoard() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        const QString marker = dir.filePath("marker");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "n=0\n"
                                         "if [ -f '")
                                  + dir.filePath("count").toUtf8()
                                  + "' ]; then n=$(cat '" + dir.filePath("count").toUtf8()
                                  + "'); fi\n"
                                    "n=$((n+1))\n"
                                    "echo \"$n\" > '"
                                  + dir.filePath("count").toUtf8()
                                  + "'\n"
                                    "if [ \"$n\" = 1 ]; then sleep 0.2; echo failed > '"
                                  + marker.toUtf8()
                                  + "'; exit 1; fi\n"
                                    "sleep 0.25\n"
                                    "printf '{\"summary\":\"hour\",\"window\":\"%s\",\"providers\":[{\"name\":\"Grok\",\"pill\":\"Normal\",\"sentence\":\"Quiet.\"}]}\\n' \"$3\"\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.applyStatus(R"({"summary":"keep","window":"15m","providers":[{"name":"Claude","pill":"Normal","sentence":"Quiet."}]})");
        backend.reload();
        QTest::qWait(40);
        backend.setBoardWindow("1h");
        QTRY_VERIFY(QFile::exists(marker));
        QFile markerFile(marker);
        QVERIFY(markerFile.open(QIODevice::ReadOnly));
        QCOMPARE(QString::fromUtf8(markerFile.readAll()).trimmed(), QString("failed"));
        QCOMPARE(backend.summary(), QString("keep"));
        QCOMPARE(backend.error(), QString());
        QCOMPARE(backend.providers().at(0).toMap().value("name").toString(), QString("Claude"));
        QTRY_COMPARE(backend.summary(), QString("hour"));
        QCOMPARE(backend.providers().at(0).toMap().value("name").toString(), QString("Grok"));
        QCOMPARE(backend.error(), QString());
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void switchUsesTheWindowTheCardsWereLoadedFor() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        const QString log = dir.filePath("log");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "echo \"$*\" >> '")
                                  + log.toUtf8()
                                  + "'\n"
                                    "if [ \"$1\" = switch ]; then echo '{}'; exit 0; fi\n"
                                    "sleep 0.4\n"
                                    "printf '{\"summary\":\"%s\",\"window\":\"%s\",\"providers\":[]}\\n' \"$3\" \"$3\"\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.applyStatus(R"({"summary":"keep","window":"15m","providers":[{"id":"openai","name":"Codex","pill":"Failing","sentence":"The only call failed.","switchTo":[{"id":"xai","name":"Grok"}]}]})");
        backend.setBoardWindow("1h");
        backend.switchProvider("openai", "xai", "Grok is working normally.");
        QTRY_VERIFY([&]() {
            QFile file(log);
            if (!file.open(QIODevice::ReadOnly))
                return false;
            const QString text = QString::fromUtf8(file.readAll());
            return text.contains("switch --to xai --source fleet-health-app --from openai --reason Grok is working normally. --window 15m");
        }());
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void statusKeepsHintSwitchTargetsAndPreference() {
        Backend backend;
        backend.applyStatus(R"({"summary":"1 of 4 providers failing","preference":{"version":1,"provider":"xai","from":"openai","setAt":"2026-12-17T20:10:00.000Z","source":"health-panel","reason":"Codex is failing; Grok is working normally."},"providers":[{"id":"openai","name":"Codex","pill":"Failing","sentence":"The only call failed.","hint":"Grok is working normally.","switchTo":[{"id":"xai","name":"Grok"}]}]})");
        QCOMPARE(backend.preference().value("provider").toString(), QString("xai"));
        QCOMPARE(backend.providers().at(0).toMap().value("hint").toString(), QString("Grok is working normally."));
        QCOMPARE(backend.providers().at(0).toMap().value("switchTo").toList().at(0).toMap().value("id").toString(),
                 QString("xai"));
    }

    void junkStatusIsAnError() {
        Backend backend;
        backend.applyStatus("not json");
        QCOMPARE(backend.error(), QString("The status was not JSON."));
        QVERIFY(backend.providers().isEmpty());
        QVERIFY(backend.summary().isEmpty());
    }

    void usageBecomesTheUsagePage() {
        Backend backend;
        backend.applyUsage(R"({
            "range":"24h",
            "providerFilter":"all",
            "sessionCount":2,
            "totals":{"uncachedInput":10,"cachedInput":20,"cacheCreation":5,"output":3,"processed":38},
            "totalCost":{"kind":"priced","usd":1.25},
            "unpricedTokens":0,
            "cacheSavingsUsd":0.5,
            "vendors":[{"provider":"anthropic","iconId":"claude","sessions":2,"tokens":{"processed":38},"cost":{"kind":"priced","usd":1.25},"share":1}],
            "series":[],
            "byType":{"input":{"tokens":10,"costUsd":0.1},"cacheRead":{"tokens":20,"costUsd":0.2},"cacheWrite":{"tokens":5,"costUsd":0.05},"output":{"tokens":3,"costUsd":0.9}},
            "breakdown":[{"mode":"model","model":"claude-haiku-5-5","provider":"anthropic","tokens":{"processed":38},"cost":{"kind":"priced","usd":1.25},"sessions":2}],
            "limits":[{"provider":"anthropic","iconId":"claude","status":"ok","session":{"percent":0.1,"resetsIn":"2d 4h","resetsAtLocal":"Dec 18, 2026, 4:00 PM","pace":"under"},"weekly":null}]
        })");
        QCOMPARE(backend.usageError(), QString());
        QCOMPARE(backend.usage().value("sessionCount").toInt(), 2);
        QCOMPARE(backend.usage().value("totalCost").toMap().value("usd").toDouble(), 1.25);
        QCOMPARE(backend.usage().value("limits").toList().at(0).toMap().value("session").toMap().value("resetsIn").toString(),
                 QString("2d 4h"));
        QCOMPARE(backend.providerLabel("anthropic"), QString("Claude"));
        QCOMPARE(backend.providerLabel("google"), QString("Gemini"));
    }

    void junkUsageIsAnError() {
        Backend backend;
        backend.applyUsage("not json");
        QCOMPARE(backend.usageError(), QString("The usage was not JSON."));
        QVERIFY(backend.usage().isEmpty());
    }

    void sessionsBecomeTheSessionsPage() {
        Backend backend;
        backend.applySessions(R"({
            "range":"24h",
            "providerFilter":"all",
            "statusFilter":"all",
            "sessionCount":1,
            "sessions":[{
                "id":"anthropic:s1",
                "sessionId":"s1",
                "synthetic":false,
                "provider":"anthropic",
                "iconId":"claude",
                "model":"claude-haiku-5-5",
                "status":"running",
                "startMs":0,
                "lastActivityMs":1000,
                "durationMs":1000,
                "callCount":2,
                "errorCount":0,
                "tokens":{"processed":38},
                "cost":{"kind":"priced","usd":0.1}
            }]
        })");
        QCOMPARE(backend.sessionsError(), QString());
        QCOMPARE(backend.sessions().value("sessionCount").toInt(), 1);
        QCOMPARE(backend.sessions().value("sessions").toList().at(0).toMap().value("status").toString(),
                 QString("running"));
        QCOMPARE(backend.sessionStatusLabel("stuck"), QString("Stuck"));
        QCOMPARE(backend.sessionStatusLabel("failed"), QString("Failed"));
    }

    void junkSessionsIsAnError() {
        Backend backend;
        backend.applySessions("not json");
        QCOMPARE(backend.sessionsError(), QString("The sessions were not JSON."));
        QVERIFY(backend.sessions().isEmpty());
    }

    void sessionDetailBecomesTheTimeline() {
        QTemporaryDir dir;
        const QString script = dir.filePath("slow-detail");
        QVERIFY(write(script,
                      "#!/bin/bash\n"
                      "if [ \"$1\" = sessions ]; then sleep 5; echo '{\"sessionCount\":0,\"sessions\":[]}'; exit 0; fi\n"
                      "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.openSession("anthropic:s1");
        backend.applySessionDetail(R"({
            "sessionCount":1,
            "sessions":[{
                "id":"anthropic:s1",
                "sessionId":"s1",
                "provider":"anthropic",
                "model":"claude-haiku-5-5",
                "status":"finished",
                "startMs":1000,
                "durationMs":5000,
                "callCount":2,
                "errorCount":1,
                "tokens":{"processed":40},
                "cost":{"kind":"priced","usd":0.2},
                "calls":[{
                    "startMs":1000,
                    "startOffsetMs":0,
                    "durationMs":1000,
                    "model":"claude-haiku-5-5",
                    "ok":true,
                    "tokens":{"processed":10},
                    "cost":{"kind":"priced","usd":0.05}
                },{
                    "startMs":3000,
                    "startOffsetMs":2000,
                    "durationMs":2000,
                    "model":"claude-haiku-5-5",
                    "ok":false,
                    "tokens":{"processed":30},
                    "cost":{"kind":"unpriced","tokens":30}
                }]
            }]
        })");
        QCOMPARE(backend.sessionDetailError(), QString());
        QCOMPARE(backend.sessionDetail().value("id").toString(), QString("anthropic:s1"));
        QCOMPARE(backend.sessionDetail().value("calls").toList().size(), 2);
        QCOMPARE(backend.sessionDetail().value("calls").toList().at(1).toMap().value("startOffsetMs").toInt(), 2000);
        QCOMPARE(backend.sessionDetail().value("calls").toList().at(1).toMap().value("ok").toBool(), false);
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void emptySessionDetailIsNotFound() {
        Backend backend;
        backend.applySessionDetail(R"({"sessionCount":0,"sessions":[]})");
        QCOMPARE(backend.sessionDetailError(), QString("Session not found."));
        QVERIFY(backend.sessionDetail().isEmpty());
    }

    void sessionDetailMustMatchSelectedId() {
        QTemporaryDir dir;
        const QString script = dir.filePath("slow-detail");
        QVERIFY(write(script,
                      "#!/bin/bash\n"
                      "if [ \"$1\" = sessions ]; then sleep 5; echo '{\"sessionCount\":0,\"sessions\":[]}'; exit 0; fi\n"
                      "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.openSession("anthropic:wanted");
        QCOMPARE(backend.selectedSessionId(), QString("anthropic:wanted"));
        backend.applySessionDetail(R"({
            "sessionCount":1,
            "sessions":[{"id":"anthropic:other","calls":[]}]
        })");
        QCOMPARE(backend.sessionDetailError(), QString("Session not found."));
        QVERIFY(backend.sessionDetail().isEmpty());

        backend.applySessionDetail(R"({
            "sessionCount":2,
            "sessions":[
                {"id":"anthropic:other","calls":[]},
                {"id":"anthropic:wanted","callCount":1,"calls":[{"startOffsetMs":0}]}
            ]
        })");
        QCOMPARE(backend.sessionDetailError(), QString());
        QCOMPARE(backend.sessionDetail().value("id").toString(), QString("anthropic:wanted"));
        QCOMPARE(backend.sessionDetail().value("callCount").toInt(), 1);
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void junkSessionDetailIsAnError() {
        Backend backend;
        backend.applySessionDetail("not json");
        QCOMPARE(backend.sessionDetailError(), QString("The session was not JSON."));
        QVERIFY(backend.sessionDetail().isEmpty());
    }

    void openSessionFetchesDetailById() {
        QTemporaryDir dir;
        const QString script = dir.filePath("echo-session");
        QVERIFY(write(script,
                      "#!/bin/bash\n"
                      "if [ \"$1\" = sessions ]; then\n"
                      "  echo \"$*\" >> '" + dir.path().toUtf8() + "/args'\n"
                      "  echo '{\"sessionCount\":1,\"sessions\":[{\"id\":\"anon:openai:1000\",\"synthetic\":true,\"calls\":[{\"startOffsetMs\":0,\"durationMs\":10,\"ok\":true}]}]}'\n"
                      "  exit 0\n"
                      "fi\n"
                      "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.openSession("anon:openai:1000");
        QTRY_COMPARE(backend.selectedSessionId(), QString("anon:openai:1000"));
        QTRY_COMPARE(backend.sessionDetail().value("id").toString(), QString("anon:openai:1000"));
        QCOMPARE(backend.sessionDetail().value("calls").toList().size(), 1);
        QFile argsFile(dir.filePath("args"));
        QVERIFY(argsFile.open(QIODevice::ReadOnly));
        const QString args = QString::fromUtf8(argsFile.readAll());
        QVERIFY(args.contains("--id anon:openai:1000"));
        QVERIFY(!args.contains("--include-calls"));

        backend.closeSession();
        backend.applySessions(R"({"sessionCount":1,"nowMs":42,"sessions":[]})");
        backend.openSession("anon:openai:1000");
        QTRY_VERIFY([&]() {
            QFile again(dir.filePath("args"));
            if (!again.open(QIODevice::ReadOnly))
                return false;
            return QString::fromUtf8(again.readAll()).contains("--now-ms 42");
        }());

        backend.closeSession();
        QCOMPARE(backend.selectedSessionId(), QString());
        QVERIFY(backend.sessionDetail().isEmpty());
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void iconCandidatesPreferOmarchyAssets() {
        QTemporaryDir dir;
        QVERIFY(write(dir.filePath("claude.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>\n"));
        QVERIFY(write(dir.filePath("claude-light.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>\n"));
        qputenv("FLEET_HEALTH_ICON_ASSETS", dir.path().toUtf8());
        Backend backend;
        const QStringList light = backend.iconCandidates("claude", true);
        QCOMPARE(light.size(), 2);
        QVERIFY(light.at(0).contains("claude-light.svg"));
        QVERIFY(light.at(1).contains("claude.svg"));
        const QStringList dark = backend.iconCandidates("claude", false);
        QCOMPARE(dark.size(), 1);
        QVERIFY(dark.at(0).contains("claude.svg"));
        qunsetenv("FLEET_HEALTH_ICON_ASSETS");
    }

    void queuedSwitchRunsAfterTheCurrentCommandFailsToStart() {
        QTemporaryDir dir;
        qputenv("FLEET_HEALTH_BIN", dir.filePath("missing-health").toUtf8());

        Backend backend;
        int changes = 0;
        connect(&backend, &Backend::boardChanged, this, [&] { ++changes; });
        backend.switchProvider("openai", "xai", "Grok is working normally.");
        backend.clearPreference();
        QTRY_VERIFY(changes >= 2);
        QCOMPARE(backend.preferenceError(), QString("Could not switch provider."));
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void laterSwitchActionsRunAfterTheInFlightSwitch() {
        QTemporaryDir dir;
        const QString script = dir.filePath("switch-queue");
        const QString log = dir.filePath("log");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "if [ \"$1\" = switch ]; then\n"
                                         "  echo \"$*\" >> '")
                                  + log.toUtf8()
                                  + "'\n"
                                    "  sleep 0.3\n"
                                    "  echo '{}'\n"
                                    "  exit 0\n"
                                    "fi\n"
                                    "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.switchProvider("openai", "xai", "Grok is working normally.");
        QTest::qWait(50);
        backend.clearPreference();
        QTRY_VERIFY([&]() {
            QFile file(log);
            if (!file.open(QIODevice::ReadOnly))
                return false;
            const QString text = QString::fromUtf8(file.readAll());
            return text.contains("--to xai") && text.contains("--clear");
        }());
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void reloadQueuedWhileStatusRunsAppliesTheLaterBoard() {
        QTemporaryDir dir;
        const QString script = dir.filePath("status-queue");
        const QString count = dir.filePath("count");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "n=0\n"
                                         "if [ -f '")
                                  + count.toUtf8()
                                  + "' ]; then n=$(cat '" + count.toUtf8()
                                  + "'); fi\n"
                                    "n=$((n+1))\n"
                                    "echo \"$n\" > '"
                                  + count.toUtf8()
                                  + "'\n"
                                    "if [ \"$n\" = 1 ]; then sleep 0.4; echo '{\"summary\":\"before\",\"providers\":[]}'; exit 0; fi\n"
                                    "echo '{\"summary\":\"after\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.reload();
        QTest::qWait(50);
        backend.reload();
        QTRY_COMPARE(backend.summary(), QString("after"));
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void destroyingBackendWhileStatusRunsDoesNotTouchTheBoard() {
        QTemporaryDir dir;
        const QString script = dir.filePath("slow-status");
        QVERIFY(write(script, "#!/bin/bash\nsleep 5\necho '{\"summary\":\"late\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        int changes = 0;
        {
            Backend backend;
            connect(&backend, &Backend::boardChanged, this, [&] { ++changes; });
            backend.applyStatus(R"({"summary":"ok","providers":[]})");
            QCOMPARE(changes, 1);
            backend.reload();
            QTest::qWait(50);
        }

        QCOMPARE(changes, 1);
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void destroyingBackendWhileUsageRunsDoesNotApplyLateUsage() {
        QTemporaryDir dir;
        const QString script = dir.filePath("slow-usage");
        QVERIFY(write(script,
                      "#!/bin/bash\n"
                      "if [ \"$1\" = usage ]; then sleep 5; echo '{\"sessionCount\":9,\"totals\":{},\"totalCost\":{\"kind\":\"priced\",\"usd\":1},\"vendors\":[],\"series\":[],\"byType\":{},\"breakdown\":[],\"limits\":[]}'; exit 0; fi\n"
                      "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        int usageChanges = 0;
        {
            Backend backend;
            connect(&backend, &Backend::usageChanged, this, [&] { ++usageChanges; });
            backend.applyUsage(R"({"sessionCount":1,"totals":{},"totalCost":{"kind":"priced","usd":0},"vendors":[],"series":[],"byType":{},"breakdown":[],"limits":[]})");
            QCOMPARE(usageChanges, 1);
            backend.reloadUsage();
            QTest::qWait(50);
        }

        QCOMPARE(usageChanges, 1);
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void destroyingBackendWhileSessionsRunsDoesNotApplyLateSessions() {
        QTemporaryDir dir;
        const QString script = dir.filePath("slow-sessions");
        QVERIFY(write(script,
                      "#!/bin/bash\n"
                      "if [ \"$1\" = sessions ]; then sleep 5; echo '{\"sessionCount\":9,\"sessions\":[]}'; exit 0; fi\n"
                      "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        int sessionsChanges = 0;
        {
            Backend backend;
            connect(&backend, &Backend::sessionsChanged, this, [&] { ++sessionsChanges; });
            backend.applySessions(R"({"sessionCount":1,"sessions":[]})");
            QCOMPARE(sessionsChanges, 1);
            backend.reloadSessions();
            QTest::qWait(50);
        }

        QCOMPARE(sessionsChanges, 1);
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void sessionsFilterChangeRestartsAnInFlightQuery() {
        QTemporaryDir dir;
        const QString script = dir.filePath("slow-then-echo");
        QVERIFY(write(script,
                      "#!/bin/bash\n"
                      "if [ \"$1\" = sessions ]; then\n"
                      "  echo \"$*\" >> '" + dir.path().toUtf8() + "/args'\n"
                      "  case \" $* \" in\n"
                      "    *\" --status \"*) echo '{\"sessionCount\":1,\"sessions\":[{\"status\":\"failed\"}]}'; exit 0 ;;\n"
                      "  esac\n"
                      "  sleep 5\n"
                      "  echo '{\"sessionCount\":9,\"sessions\":[]}'\n"
                      "  exit 0\n"
                      "fi\n"
                      "echo '{\"summary\":\"ok\",\"providers\":[]}'\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.reloadSessions();
        QTest::qWait(50);
        backend.setSessionsStatus("failed");
        QTRY_COMPARE(backend.sessions().value("sessionCount").toInt(), 1);
        QCOMPARE(backend.sessionsError(), QString());
        QCOMPARE(backend.sessions().value("sessions").toList().at(0).toMap().value("status").toString(),
                 QString("failed"));
        QFile argsFile(dir.filePath("args"));
        QVERIFY(argsFile.open(QIODevice::ReadOnly));
        QVERIFY(QString::fromUtf8(argsFile.readAll()).contains("--status failed"));
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void themeFallsBack() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        QCOMPARE(theme.accent(), QColor("#FFD60A"));
        QCOMPARE(theme.accentForeground(), QColor("black"));
        QCOMPARE(theme.boardNote(), QColor("#e0af68"));
        QCOMPARE(theme.statusInk("slower"), QColor("#e0af68"));
        QCOMPARE(theme.statusInk("normal"), QColor("#9ece6a"));
        QCOMPARE(theme.statusInk("failing"), QColor("#f7768e"));
        QCOMPARE(theme.statusInk("learning"), theme.foreground());
        QCOMPARE(theme.statusInk("idle"), theme.foreground());
        QCOMPARE(theme.statusInk("notReporting"), theme.foreground());
        QCOMPARE(theme.severityInk("warning"), theme.statusInk("slower"));
        QCOMPARE(theme.severityInk("urgent"), theme.statusInk("failing"));
        QCOMPARE(theme.severityInk(""), theme.foreground());
        QCOMPARE(theme.severityInk("purple"), theme.foreground());
        QVERIFY(contrastRatio(theme.boardNote(), theme.background()) >= 4.5);
        QVERIFY(contrastRatio(theme.statusInk("normal"), theme.background()) >= 4.5);
        QVERIFY(contrastRatio(theme.statusInk("failing"), theme.background()) >= 4.5);
        QVERIFY(!theme.light());
        QCOMPARE(theme.radius(), 0);
    }

    void statusInkSkipsYellowThatDoesNotRead() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "mode = \"dark\"\n"
                                                         "background = \"#121212\"\n"
                                                         "foreground = \"#bebebe\"\n"
                                                         "yellow = \"#b91c1c\"\n"
                                                         "green = \"#9ece6a\"\n"
                                                         "red = \"#f7768e\"\n"
                                                         "accent = \"#e68e0d\"\n"));
        Theme matte(dir.path());
        QVERIFY(contrastRatio(QColor("#b91c1c"), QColor("#121212")) < 4.5);
        QCOMPARE(matte.boardNote(), QColor("#e68e0d"));
        QCOMPARE(matte.statusInk("slower"), QColor("#e68e0d"));
        QVERIFY(contrastRatio(matte.statusInk("slower"), matte.background()) >= 4.5);
        QCOMPARE(matte.statusInk("learning"), QColor("#bebebe"));

        QVERIFY(write(dir.path() + "/theme/colors.toml", "mode = \"dark\"\n"
                                                         "background = \"#121212\"\n"
                                                         "foreground = \"#bebebe\"\n"
                                                         "yellow = \"#b91c1c\"\n"
                                                         "accent = \"#3a0a0a\"\n"));
        Theme neither(dir.path());
        QCOMPARE(neither.boardNote(), QColor("#bebebe"));
        QCOMPARE(neither.statusInk("slower"), QColor("#bebebe"));
        QVERIFY(contrastRatio(neither.statusInk("slower"), neither.background()) >= 4.5);
    }

    void themeReadsThePalette() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "mode = \"light\"\n"
                                                         "theme_type = \"dark\"\n"
                                                         "accent = \"#112233\"\n"
                                                         "bg = #fafafa # paper\n"
                                                         "foreground = '#202020'\n"
                                                         "color1 = \"#aa0000\"\n"));

        Theme theme(dir.path());
        QCOMPARE(theme.accent(), QColor("#112233"));
        QCOMPARE(theme.accentForeground(), QColor("white"));
        QCOMPARE(theme.background(), QColor("#fafafa"));
        QCOMPARE(theme.foreground(), QColor("#202020"));
        QCOMPARE(theme.colors().value("red").value<QColor>(), QColor("#aa0000"));
        QVERIFY(theme.light());
        QCOMPARE(theme.boardNote(), QColor("#202020"));
        QCOMPARE(theme.statusInk("slower"), QColor("#202020"));
        QCOMPARE(theme.statusInk("learning"), QColor("#202020"));
        QVERIFY(contrastRatio(theme.boardNote(), theme.background()) >= 4.5);
    }

    void themeAsksHyprlandAgainOnlyWhenItReloads() {
        // The fake Hyprland lives outside the theme directory, whose changes
        // the Theme also follows.
        QTemporaryDir dir, hypr;
        const QString command = fakeHyprctl(hypr.path());
        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":4}"));
        QLocalServer events;
        QVERIFY(events.listen(hypr.filePath("events.sock")));

        // Once on start, and once more when the event socket connects.
        Theme theme(dir.path(), nullptr, command, events.fullServerName());
        QTRY_VERIFY(events.hasPendingConnections());
        QLocalSocket *hyprland = events.nextPendingConnection();
        QTRY_COMPARE(lines(hypr.filePath("calls")), 2);
        QTRY_COMPARE(theme.radius(), 4);

        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":10}"));
        QTest::qWait(300);
        QCOMPARE(lines(hypr.filePath("calls")), 2);
        // Events arrive in pieces; only a whole configreloaded line counts.
        hyprland->write("activewindow>>kitty,~\nconfigrel");
        hyprland->flush();
        QTest::qWait(100);
        QCOMPARE(lines(hypr.filePath("calls")), 2);
        hyprland->write("oaded>>\n");
        QTRY_COMPARE(theme.radius(), 10);
        QCOMPARE(lines(hypr.filePath("calls")), 3);
    }

    void themeReachesHyprlandOnceItListens() {
        QTemporaryDir dir, hypr;
        const QString command = fakeHyprctl(hypr.path());
        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":4}"));
        Theme theme(dir.path(), nullptr, command, hypr.filePath("events.sock"));
        QTRY_COMPARE(theme.radius(), 4);

        QVERIFY(write(hypr.filePath("response.json"), "{\"int\":8}"));
        QLocalServer events;
        QVERIFY(events.listen(hypr.filePath("events.sock")));
        QTRY_VERIFY_WITH_TIMEOUT(events.hasPendingConnections(), 5000);
        QTRY_COMPARE(theme.radius(), 8);
    }

    void translatorFallsBackToEnglish() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language", dir.path());
        QCOMPARE(translator.language(), QString("en"));
        QVERIFY(translator.translate("Main", "Save").isNull());
    }

    void translatorFollowsTheLanguageFile() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "pt-BR\n"));
        QVERIFY(write(dir.path() + "/pt.json", R"({"Save": "Guardar", "Open": "Abrir"})"));
        QVERIFY(write(dir.path() + "/pt-BR.json", R"({"Save": "Salvar"})"));

        Translator translator(dir.path() + "/language", dir.path());
        QCOMPARE(translator.language(), QString("pt-BR"));
        QCOMPARE(translator.translate("Main", "Save"), QString("Salvar"));
        QCOMPARE(translator.translate("Main", "Open"), QString("Abrir"));
        QVERIFY(translator.translate("Main", "Quit").isNull());
    }

    void translatorSeesAFirstPick() {
        // Before the first pick there is no ~/.config/omarchy to watch.
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/da.json", R"({"Save": "Gem"})"));
        Translator translator(dir.path() + "/omarchy/language", dir.path());
        QVERIFY(QDir(dir.path()).mkpath("omarchy"));
        QVERIFY(write(dir.path() + "/omarchy/language", "da\n"));
        QTRY_COMPARE(translator.translate("Main", "Save"), QString("Gem"));
    }

    void translatorPicksPluralForms() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "ru\n"));
        QVERIFY(write(dir.path() + "/en.json", R"({"%n clips": {"one": "%n clip", "other": "%n clips"},
                                                   "%n files": {"one": "%n file", "other": "%n files"}})"));
        QVERIFY(write(dir.path() + "/ru.json", R"({"%n clips": {"one": "%n клип", "few": "%n клипа", "many": "%n клипов", "other": "%n клипа"}})"));

        Translator translator(dir.path() + "/language", dir.path());
        QCOMPARE(translator.translate("Main", "%n clips", nullptr, 21), QString("%n клип"));
        QCOMPARE(translator.translate("Main", "%n clips", nullptr, 22), QString("%n клипа"));
        QCOMPARE(translator.translate("Main", "%n clips", nullptr, 25), QString("%n клипов"));
        // An untranslated counted string falls back to English, with English rules.
        QCOMPARE(translator.translate("Main", "%n files", nullptr, 21), QString("%n files"));
    }

    void englishCatalogListsEveryString() {
        // en.json is what translators work from: every text the sources
        // translate is in it, as itself or, when counted, as its English
        // plural forms, and nothing else is.
        const QString sources = QFileInfo(QFINDTESTDATA("../src/Main.qml")).absolutePath();
        QStringList problems;
        const QMap<QString, bool> used = translatables(sources, &problems);
        const QJsonObject english = readCatalog(sources + "/i18n/en.json");
        for (auto it = used.begin(); it != used.end(); ++it) {
            const QJsonValue value = english.value(it.key());
            if (value.isUndefined())
                problems << "missing from en.json: " + it.key();
            else if (it.value() && (value.toObject().keys() != QStringList{"one", "other"}
                                    || value.toObject().value("other").toString() != it.key()))
                problems << "counted, so needs its one and other forms: " + it.key();
            else if (!it.value() && value.toString() != it.key())
                problems << "should be itself: " + it.key();
        }
        for (const QString &key : english.keys())
            if (!used.contains(key))
                problems << "in en.json but no source translates it: " + key;
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void catalogsMatchTheEnglishOne() {
        // A catalog may lack a string (it shows in English meanwhile), but what
        // it has translates something in en.json, with the same placeholders,
        // and a counted string has every form its language uses.
        const QString folder = QFileInfo(QFINDTESTDATA("../src/i18n/en.json")).absolutePath();
        const QJsonObject english = readCatalog(folder + "/en.json");
        QStringList problems;
        for (const QFileInfo &file : QDir(folder).entryInfoList({"*.json"}, QDir::Files)) {
            const QString code = file.completeBaseName();
            const QJsonObject catalog = readCatalog(file.filePath());
            if (catalog.isEmpty())
                problems << code + ": not a JSON object, or empty";
            // Some languages reach a form only at a million ("many" in French).
            QSet<QString> categories{"other", Translator::pluralCategory(code, 1000000)};
            for (long long n = 0; n <= 1000; ++n)
                categories << Translator::pluralCategory(code, n);
            for (auto it = catalog.begin(); it != catalog.end(); ++it) {
                const QString where = code + ": " + it.key() + ": ";
                const QJsonValue source = english.value(it.key());
                if (source.isUndefined()) {
                    problems << where + "not in en.json";
                } else if (source.isString()) {
                    if (!it.value().isString() || it.value().toString().isEmpty())
                        problems << where + "needs a translation";
                    else if (placeholders(it.value().toString()) != placeholders(it.key()))
                        problems << where + "has other placeholders than the English";
                } else {
                    const QJsonObject forms = it.value().toObject();
                    const QStringList wanted = placeholders(source.toObject().value("other").toString());
                    for (const QString &category : categories)
                        if (forms.value(category).toString().isEmpty())
                            problems << where + "needs its " + category + " form";
                    // A form other than "other" may say its number in words.
                    for (auto form = forms.begin(); form != forms.end(); ++form) {
                        const QStringList has = placeholders(form.value().toString());
                        QStringList needed = wanted;
                        if (form.key() != "other")
                            needed.removeIf([&](const QString &p) { return p.endsWith('n') && !has.contains(p); });
                        if (has != needed)
                            problems << where + form.key() + " has other placeholders than the English";
                    }
                }
            }
        }
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void boardRendersEmptyAndPopulatedCards() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        const QString log = dir.filePath("log");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "echo \"$*\" >> '")
                                  + log.toUtf8()
                                  + "'\n"
                                    "if [ \"$1\" = switch ]; then echo '{}'; exit 0; fi\n"
                                    "win=15m\n"
                                    "if [ \"$2\" = --window ]; then win=\"$3\"; fi\n"
                                    "printf '{\"summary\":\"%s\",\"window\":\"%s\",\"providers\":[]}\\n' \"$win\" \"$win\"\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        qputenv("FLEET_HEALTH_BIN", script.toUtf8());

        QTemporaryDir themeDir;
        Translator translator(themeDir.path() + "/language");
        QCoreApplication::installTranslator(&translator);
        Theme theme(themeDir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));
        window->resize(960, 720);

        backend.applyStatus(R"({
            "summary":"2 of 4 providers still learning",
            "providers":[
                {"id":"anthropic","name":"Claude","state":"learning","pill":"Still learning","sentence":"No calls in the last 15 minutes.","learning":{"text":"Seen 4 of 20 successful calls"},"metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":null}},
                {"id":"xai","name":"Grok","state":"learning","pill":"Still learning","sentence":"No calls in the last 15 minutes.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":"2 d ago"}},
                {"id":"openai","name":"Codex","state":"idle","pill":"Idle","sentence":"No calls in the last 15 minutes.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":null}},
                {"id":"google","name":"Gemini","state":"notReporting","pill":"Not reporting","sentence":"No calls in the last 7 days.","metrics":{"calls":0,"errorRate":null,"median":null,"slow":null,"lastSeen":null}}
            ]
        })");
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 4);
        QVERIFY(item(window->contentItem(), "providerMark")->width() >= 22);
        QCOMPARE(item(window->contentItem(), "providerRail")->x(), 0);
        QCOMPARE(item(window->contentItem(), "providerPill")->property("text").toString(), QString("Still learning"));
        QCOMPARE(item(window->contentItem(), "providerPill")->property("color").value<QColor>(), theme.statusInk("learning"));
        QCOMPARE(item(window->contentItem(), "providerSentence")->property("color").value<QColor>(), theme.foreground());
        QCOMPARE(item(window->contentItem(), "providerSentence")->property("text").toString(),
                 QString("No calls in the last 15 minutes."));
        QCOMPARE(item(window->contentItem(), "providerLearning")->property("text").toString(),
                 QString("Seen 4 of 20 successful calls"));
        QCOMPARE(item(window->contentItem(), "providerCalls")->property("text").toString(), QString("0"));
        bool sawUnseen = false, sawTwoDays = false;
        for (auto *label : items(window->contentItem(), "providerLastSeen")) {
            if (label->property("text").toString() == QLatin1String("Not seen yet"))
                sawUnseen = true;
            if (label->property("text").toString() == QLatin1String("2 d ago"))
                sawTwoDays = true;
        }
        QVERIFY(sawUnseen);
        QVERIFY(sawTwoDays);
        QTRY_COMPARE(item(window->contentItem(), "providerGrid")->property("columns").toInt(), 2);
        window->resize(640, 720);
        QTRY_COMPARE(item(window->contentItem(), "providerGrid")->property("columns").toInt(), 1);
        window->resize(960, 720);
        QTRY_COMPARE(item(window->contentItem(), "providerGrid")->property("columns").toInt(), 2);

        backend.applyStatus(R"({
            "summary":"1 of 4 providers failing, 1 slower than usual, 1 still learning",
            "preference":{"version":1,"provider":"anthropic","from":"openai","setAt":"2026-12-17T20:10:00.000Z","source":"fleet-health-app","reason":"Codex is failing."},
            "providers":[
                {"id":"openai","name":"Codex","state":"failing","pill":"Failing","maker":"OpenAI","model":"gpt-5.5","sentence":"All 3 calls failed.","hint":"Claude is working normally.","status":"OpenAI status: degraded since 8:05. It is them, not you.","metrics":{"calls":3,"errorRate":"100%","median":null,"slow":null,"lastSeen":"just now","severity":{"errorRate":"urgent","slow":null}},"switchTo":[{"id":"anthropic","name":"Claude"}]},
                {"id":"xai","name":"Grok","state":"slower","pill":"Slower than usual","sentence":"Slow replies take 2.1 s, normally 1.0 s. No failures.","metrics":{"calls":5,"errorRate":"0%","median":"2.1 s","slow":"2.1 s","lastSeen":"just now","severity":{"errorRate":null,"slow":"warning"}},"switchTo":[{"id":"anthropic","name":"Claude"}]},
                {"id":"google","name":"Gemini","state":"learning","pill":"Still learning","sentence":"Replies take 0.9 s. No failures.","metrics":{"calls":4,"errorRate":"0%","median":"0.9 s","slow":"0.9 s","lastSeen":"just now"}},
                {"id":"anthropic","name":"Claude","state":"normal","pill":"Normal","sentence":"Replies take 1.0 s, normally 1.0 s. No failures.","metrics":{"calls":10,"errorRate":"0%","median":"1.0 s","slow":"1.0 s","lastSeen":"just now"}}
            ]
        })");
        QTRY_VERIFY(item(window->contentItem(), "preference")->isVisible());
        QCOMPARE(item(window->contentItem(), "preference")->property("text").toString(),
                 QString("Chief-of-staff prefers Claude"));
        bool sawFailing = false, sawSlower = false, sawNormal = false, sawRate = false, sawMedian = false;
        for (auto *pill : items(window->contentItem(), "providerPill")) {
            const QString text = pill->property("text").toString();
            const QColor color = pill->property("color").value<QColor>();
            if (text == QLatin1String("Failing")) {
                sawFailing = true;
                QCOMPARE(color, theme.statusInk("failing"));
            } else if (text == QLatin1String("Slower than usual")) {
                sawSlower = true;
                QCOMPARE(color, theme.statusInk("slower"));
            } else if (text == QLatin1String("Normal")) {
                sawNormal = true;
                QCOMPARE(color, theme.statusInk("normal"));
            }
            QVERIFY(contrastRatio(color, theme.background()) >= 4.5);
        }
        for (auto *label : items(window->contentItem(), "providerErrorRate")) {
            if (label->isVisible() && label->property("text").toString() == QLatin1String("100%"))
                sawRate = true;
        }
        for (auto *label : items(window->contentItem(), "providerMedian")) {
            if (label->isVisible() && label->property("text").toString() == QLatin1String("2.1 s"))
                sawMedian = true;
        }
        QVERIFY(sawFailing);
        QVERIFY(sawSlower);
        QVERIFY(sawNormal);
        QVERIFY(sawRate);
        QVERIFY(sawMedian);
        QCOMPARE(item(window->contentItem(), "providerStatus")->property("text").toString(),
                 QString("OpenAI status: degraded since 8:05. It is them, not you."));
        QCOMPARE(item(window->contentItem(), "providerHint")->property("color").value<QColor>(), theme.boardNote());

        auto *switchButton = item(window->contentItem(), "switchProvider");
        QVERIFY(switchButton && switchButton->isVisible());
        QVERIFY(QMetaObject::invokeMethod(switchButton, "clicked"));
        QTRY_VERIFY(item(window->contentItem(), "cancelSwitch") && item(window->contentItem(), "cancelSwitch")->isVisible());
        backend.applyStatus(R"({
            "summary":"1 of 4 providers failing",
            "providers":[{"id":"openai","name":"Codex","state":"failing","pill":"Failing","sentence":"All 3 calls failed."}]
        })");
        QTRY_VERIFY(item(window->contentItem(), "cancelSwitch") && item(window->contentItem(), "cancelSwitch")->isVisible());
        QVERIFY(QMetaObject::invokeMethod(item(window->contentItem(), "cancelSwitch"), "clicked"));
        QTRY_VERIFY(!item(window->contentItem(), "cancelSwitch") || !item(window->contentItem(), "cancelSwitch")->isVisible());

        backend.applyStatus(R"({
            "summary":"1 of 4 providers failing",
            "preference":{"version":1,"provider":"anthropic","setAt":"2026-12-17T20:10:00.000Z"},
            "providers":[{"id":"openai","name":"Codex","state":"failing","pill":"Failing","sentence":"All 3 calls failed.","hint":"Claude is working normally.","switchTo":[{"id":"anthropic","name":"Claude"}]}]
        })");
        QTRY_VERIFY(item(window->contentItem(), "clearPreference")->isVisible());
        QVERIFY(QMetaObject::invokeMethod(item(window->contentItem(), "clearPreference"), "clicked"));
        QVERIFY(QMetaObject::invokeMethod(item(window->contentItem(), "window1h"), "clicked"));
        QTRY_VERIFY([&]() {
            QFile file(log);
            if (!file.open(QIODevice::ReadOnly))
                return false;
            const QString text = QString::fromUtf8(file.readAll());
            return text.contains("--clear") && text.contains("status --window 1h");
        }());
        QTRY_VERIFY(item(window->contentItem(), "window1h")->property("checked").toBool());

        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
        QCoreApplication::removeTranslator(&translator);
        qunsetenv("FLEET_HEALTH_BIN");
    }

    void idleAndNotReportingCardsSayWhichTheyAre() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "en\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);

        backend.applyStatus(idleStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 2);
        QHash<QString, QColor> inkByPill;
        for (auto *pill : items(window->contentItem(), "providerPill"))
            if (effectivelyVisible(pill))
                inkByPill.insert(pill->property("text").toString(), pill->property("color").value<QColor>());
        QCOMPARE(inkByPill.size(), 2);
        QCOMPARE(inkByPill.value("Idle"), theme.statusInk("idle"));
        QCOMPARE(inkByPill.value("Not reporting"), theme.statusInk("notReporting"));
        QStringList sentences;
        for (auto *sentence : items(window->contentItem(), "providerSentence"))
            sentences << sentence->property("text").toString();
        QCOMPARE(sentences, QStringList({"No calls in the last 15 minutes.", "No calls in the last 7 days."}));

        backend.setPage("fleet");
        backend.applyFleet(fleetIdlePayload());
        QTRY_COMPARE(items(window->contentItem(), "fleetProvider").size(), 2);
        QStringList fleetPills;
        for (auto *pill : items(window->contentItem(), "fleetPill"))
            if (effectivelyVisible(pill))
                fleetPills << pill->property("text").toString();
        QCOMPARE(fleetPills, QStringList({"Idle", "Not reporting"}));
    }

    void idleAndNotReportingPillsAreTranslated() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "da\n"));
        Translator translator(dir.path() + "/language");
        QCoreApplication::installTranslator(&translator);
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);

        backend.applyStatus(idleStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 2);
        QStringList pills;
        for (auto *pill : items(window->contentItem(), "providerPill"))
            if (effectivelyVisible(pill))
                pills << pill->property("text").toString();
        QCOMPARE(pills, QStringList({"Inaktiv", "Rapporterer ikke"}));

        backend.setPage("fleet");
        backend.applyFleet(fleetIdlePayload());
        QTRY_COMPARE(items(window->contentItem(), "fleetProvider").size(), 2);
        QStringList fleetPills;
        for (auto *pill : items(window->contentItem(), "fleetPill"))
            if (effectivelyVisible(pill))
                fleetPills << pill->property("text").toString();
        QCOMPARE(fleetPills, QStringList({"Inaktiv", "Rapporterer ikke"}));
    }

    void cardsShowHeadroomRoleAndRecommendation() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "en\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);

        backend.applyStatus(routingStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 4);
        QCOMPARE(shownTexts(window, "providerRole"),
                 QStringList({"Best for implementation & tests", "Best for UI & architecture", "Best for security & review",
                              "Best for large-context research"}));
        QCOMPARE(shownTexts(window, "providerHeadroom"),
                 QStringList({"Avoid for now  ·  60% of session quota left", "Near quota  ·  12% of weekly quota left",
                              "Underused  ·  75% of monthly quota left (last known)", "Quota not reported"}));
        const QString advice = "Recommended: switch to Grok (Underused  ·  75% of monthly quota left (last known))";
        QCOMPARE(shownTexts(window, "providerRecommend"), QStringList({advice, advice}));
        QCOMPARE(shownTexts(window, "providerHint"), QStringList());
        QCOMPARE(items(window->contentItem(), "providerHeadroom").at(1)->property("color").value<QColor>(),
                 theme.severityInk("warning"));
        QStringList ready;
        for (auto *button : items(window->contentItem(), "useNext"))
            if (button->isEnabled())
                ready << button->property("providerId").toString();
        QCOMPARE(ready, QStringList({"anthropic", "xai"}));

        backend.applyStatus(idleStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 2);
        QCOMPARE(shownTexts(window, "providerHeadroom") + shownTexts(window, "providerRole"), QStringList());
        QVERIFY(!useNextButton(window, "openai")->isEnabled());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void routingCuesAreTranslated() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "da\n"));
        Translator translator(dir.path() + "/language");
        QCoreApplication::installTranslator(&translator);
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);

        backend.applyStatus(routingStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 4);
        QCOMPARE(shownTexts(window, "providerRole"),
                 QStringList({"Bedst til implementering og test", "Bedst til UI og arkitektur", "Bedst til sikkerhed og review",
                              "Bedst til research med stor kontekst"}));
        QCOMPARE(shownTexts(window, "providerHeadroom"),
                 QStringList({"Undgå indtil videre  ·  60% af sessionskvoten tilbage", "Tæt på kvoten  ·  12% af ugekvoten tilbage",
                              "Underudnyttet  ·  75% af månedskvoten tilbage (senest kendt)", "Kvote ikke rapporteret"}));
        QCOMPARE(shownTexts(window, "providerRecommend").value(0),
                 QString("Anbefalet: skift til Grok (Underudnyttet  ·  75% af månedskvoten tilbage (senest kendt))"));
        QCOMPARE(useNextButton(window, "xai")->property("text").toString(), QString("Brug som næste"));
    }

    void useNextWritesThePreferenceInOneClick() {
        const QString node = QStandardPaths::findExecutable("node");
        QVERIFY2(!node.isEmpty(), "this test runs the real CLI, so it needs node on PATH");
        const QString cli = QFileInfo(QFINDTESTDATA("../../../packages/health/src/main.js")).absoluteFilePath();
        QTemporaryDir dir;
        const QString state = dir.path() + "/state";
        const QString preferencePath = state + "/tracefleet/preferred-provider.json";
        RestoreEnv home("HOME", dir.path().toUtf8());
        RestoreEnv xdg("XDG_STATE_HOME", state.toUtf8());
        RestoreEnv store("TRACEFLEET_HEALTH_STORE", (dir.path() + "/calls.jsonl").toUtf8());
        RestoreEnv preference("TRACEFLEET_PREFERRED_PROVIDER_FILE", preferencePath.toUtf8());
        const QString script = dir.filePath("health");
        QVERIFY(write(script, "#!/bin/bash\nexec '" + node.toUtf8() + "' '" + cli.toUtf8() + "' \"$@\"\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        RestoreEnv bin("FLEET_HEALTH_BIN", script.toUtf8());
        QByteArray calls;
        for (int i = 0; i < 5; ++i)
            calls += QJsonDocument(QJsonObject{{"source", "grok"}, {"provider", "xai"}, {"model", "grok-5"}, {"ok", true},
                                               {"at", QDateTime::currentDateTimeUtc().addDays(-2).addSecs(i).toString(Qt::ISODateWithMs)},
                                               {"durationMs", 900}}).toJson(QJsonDocument::Compact) + "\n";
        QVERIFY(write(dir.path() + "/calls.jsonl", calls));
        QVERIFY(QDir().mkpath(state + "/omarchy/agents/usage"));
        QVERIFY(write(state + "/omarchy/agents/usage/grok.json",
                      R"({"id":"grok","limits":[{"label":"Weekly","percent":0.36,"resetsAt":""}]})"));

        QVERIFY(write(dir.path() + "/language", "en\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        window->resize(960, 1500);
        backend.reload();
        QTRY_COMPARE_WITH_TIMEOUT(items(window->contentItem(), "providerCard").size(), 4, 15000);
        QTRY_VERIFY(useNextButton(window, "xai") && useNextButton(window, "xai")->width() > 1);
        QTest::qWait(100);
        QVERIFY(shownTexts(window, "providerHeadroom").contains("Underused  ·  64% of weekly quota left"));
        auto *button = useNextButton(window, "xai");
        QVERIFY(button->isEnabled());
        QCOMPARE(button->property("text").toString(), QString("Use next"));
        QVERIFY(!QFile::exists(preferencePath));

        // The offscreen platform turns hover effects off, so ask for them.
        QVERIFY(button->setProperty("hoverEnabled", true));
        QTest::mouseMove(window, centerOf(button));
        QTRY_COMPARE(window->cursor().shape(), Qt::PointingHandCursor);
        QTRY_COMPARE(button->property("edge").toInt(), 2);
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(button));
        QTRY_VERIFY_WITH_TIMEOUT(QFile::exists(preferencePath), 15000);
        const QJsonObject written = readCatalog(preferencePath);
        QCOMPARE(written.keys(), QStringList({"from", "provider", "reason", "setAt", "source", "version"}));
        QCOMPARE(written.value("version").toInt(), 1);
        QCOMPARE(written.value("provider").toString(), QString("xai"));
        QVERIFY(written.value("from").isNull());
        QCOMPARE(written.value("source").toString(), QString("fleet-health-app"));
        QCOMPARE(QFile::permissions(preferencePath) & (QFile::ReadGroup | QFile::WriteGroup | QFile::ReadOther | QFile::WriteOther),
                 QFile::Permissions());

        QTRY_VERIFY_WITH_TIMEOUT(useNextButton(window, "xai") && useNextButton(window, "xai")->property("accented").toBool(), 15000);
        button = useNextButton(window, "xai");
        QCOMPARE(button->property("text").toString(), QString("✓ Next up"));
        QCOMPARE(button->property("fill").value<QColor>(), theme.controlFill(true));
        QCOMPARE(button->property("ink").value<QColor>(), theme.controlInk(true));
        QCOMPARE(shownTexts(window, "useNext").count("✓ Next up"), 1);
        QCOMPARE(shownTexts(window, "useNext").count("Use next"), 3);
        QCOMPARE(backend.preferenceError(), QString());
        QCOMPARE(lines(state + "/tracefleet/provider-switches.jsonl"), 1);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void useNextAnswersTheKeyboardAndSwitchFollowsTheRecommendation() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        const QString log = dir.filePath("log");
        QVERIFY(write(script, "#!/bin/bash\n[ \"$1\" = switch ] && echo \"$*\" >> '" + log.toUtf8() + "'\nexit 1\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        RestoreEnv bin("FLEET_HEALTH_BIN", script.toUtf8());
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.applyStatus(routingStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 4);

        auto *button = useNextButton(window, "xai");
        button->forceActiveFocus(Qt::TabFocusReason);
        QTRY_COMPARE(button->property("edge").toInt(), 2);
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_COMPARE(logLines(log).value(0),
                     QString("switch --to xai --source fleet-health-app --reason Picked with Use next. --window 15m"));

        QVERIFY(QMetaObject::invokeMethod(item(window->contentItem(), "switchProvider"), "clicked"));
        QTRY_COMPARE(shownTexts(window, "confirmSwitchLabel"), QStringList({"Confirm switch to Grok"}));
        QVERIFY(QMetaObject::invokeMethod(item(window->contentItem(), "confirmSwitch"), "clicked"));
        QTRY_COMPARE(logLines(log).value(1),
                     QString("switch --to xai --source fleet-health-app --from openai --reason Codex is failing; Grok is idle. --window 15m"));
    }

    void boardRailFollowsTheLeadingEdge() {
        struct DirectionGuard {
            explicit DirectionGuard(Qt::LayoutDirection direction) { QGuiApplication::setLayoutDirection(direction); }
            ~DirectionGuard() { QGuiApplication::setLayoutDirection(Qt::LeftToRight); }
        } guard(Qt::RightToLeft);

        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));
        window->resize(960, 720);
        QGuiApplication::setLayoutDirection(Qt::RightToLeft);
        backend.applyStatus(R"({"summary":"1 of 4 providers failing","providers":[{"id":"openai","name":"Codex","pill":"Failing","sentence":"The only call failed."}]})");
        QTRY_VERIFY(item(window->contentItem(), "providerRail"));
        auto *rail = item(window->contentItem(), "providerRail");
        auto *card = item(window->contentItem(), "providerCard");
        QTRY_VERIFY(card->width() > 100);
        QTRY_VERIFY(rail->x() > card->width() / 2);
        QVERIFY(item(window->contentItem(), "providerMark")->width() >= 22);
    }

    void boardBadgeFollowsMatteAndLightThemes() {
        {
            QTemporaryDir dir;
            QVERIFY(QDir(dir.path()).mkpath("theme"));
            QVERIFY(write(dir.path() + "/theme/colors.toml", "mode = \"dark\"\n"
                                                             "background = \"#121212\"\n"
                                                             "foreground = \"#bebebe\"\n"
                                                             "yellow = \"#b91c1c\"\n"
                                                             "accent = \"#e68e0d\"\n"));
            Translator translator(dir.path() + "/language");
            Theme theme(dir.path());
            Backend backend;
            QQmlApplicationEngine engine;
            engine.rootContext()->setContextProperty("translator", &translator);
            engine.rootContext()->setContextProperty("theme", &theme);
            engine.rootContext()->setContextProperty("backend", &backend);
            engine.rootContext()->setContextProperty("preferences", defaultPreferences());
            engine.load(QUrl("qrc:/Main.qml"));
            QVERIFY(!engine.rootObjects().isEmpty());
            auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
            QVERIFY(QTest::qWaitForWindowExposed(window));
            backend.applyStatus(R"({"summary":"1 of 4 providers slower than usual","providers":[{"id":"xai","name":"Grok","state":"slower","pill":"Slower than usual","sentence":"Slow replies take 2.1 s, normally 1.0 s. No failures."}]})");
            QTRY_VERIFY(item(window->contentItem(), "providerPill"));
            const QColor pill = item(window->contentItem(), "providerPill")->property("color").value<QColor>();
            const QColor sentence = item(window->contentItem(), "providerSentence")->property("color").value<QColor>();
            QCOMPARE(pill, QColor("#e68e0d"));
            QCOMPARE(sentence, QColor("#bebebe"));
            QVERIFY(contrastRatio(pill, theme.background()) >= 4.5);
            QVERIFY(contrastRatio(sentence, theme.background()) >= 4.5);
        }
        {
            QTemporaryDir dir;
            QVERIFY(QDir(dir.path()).mkpath("theme"));
            QVERIFY(write(dir.path() + "/theme/colors.toml", "mode = \"light\"\n"
                                                             "background = \"#fafafa\"\n"
                                                             "foreground = \"#202020\"\n"
                                                             "yellow = \"#e0af68\"\n"
                                                             "accent = \"#f5d76e\"\n"));
            Translator translator(dir.path() + "/language");
            Theme theme(dir.path());
            Backend backend;
            QQmlApplicationEngine engine;
            engine.rootContext()->setContextProperty("translator", &translator);
            engine.rootContext()->setContextProperty("theme", &theme);
            engine.rootContext()->setContextProperty("backend", &backend);
            engine.rootContext()->setContextProperty("preferences", defaultPreferences());
            engine.load(QUrl("qrc:/Main.qml"));
            QVERIFY(!engine.rootObjects().isEmpty());
            auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
            QVERIFY(QTest::qWaitForWindowExposed(window));
            backend.applyStatus(R"({"summary":"1 of 4 providers slower than usual","providers":[{"id":"xai","name":"Grok","state":"slower","pill":"Slower than usual","sentence":"Slow replies take 2.1 s, normally 1.0 s. No failures."}]})");
            QTRY_VERIFY(item(window->contentItem(), "providerPill"));
            const QColor pill = item(window->contentItem(), "providerPill")->property("color").value<QColor>();
            const QColor sentence = item(window->contentItem(), "providerSentence")->property("color").value<QColor>();
            QCOMPARE(pill, QColor("#202020"));
            QCOMPARE(sentence, QColor("#202020"));
            QVERIFY(contrastRatio(pill, theme.background()) >= 4.5);
            QVERIFY(contrastRatio(sentence, theme.background()) >= 4.5);
        }
    }

    void windowLoadsAndAnswersTheKeyboard() {
        // A temp language and theme, so the test never depends on the desktop's.
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        QCoreApplication::installTranslator(&translator);
        Theme theme(dir.path());
        Backend backend;

        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));
        window->requestActivate();
        QVERIFY(QTest::qWaitForWindowActive(window));

        auto *empty = item(window->contentItem(), "empty");
        QVERIFY(empty);
        QVERIFY(empty->isVisible());
        QCOMPARE(empty->property("color").value<QColor>(), theme.foreground());
        QVERIFY(item(window->contentItem(), "window15m")->property("checked").toBool());

        backend.applyStatus(R"({"summary":"1 of 4 providers failing","providers":[{"name":"Grok","pill":"Failing","sentence":"The only call failed."}]})");
        auto *summary = item(window->contentItem(), "summary");
        QVERIFY(summary);
        QCOMPARE(summary->property("text").toString(), QString("1 of 4 providers failing"));
        QTRY_VERIFY(item(window->contentItem(), "providerName"));
        QCOMPARE(item(window->contentItem(), "providerName")->property("text").toString(), QString("Grok"));
        QCOMPARE(item(window->contentItem(), "providerPill")->property("text").toString(), QString("Failing"));
        QCOMPARE(item(window->contentItem(), "providerPill")->property("color").value<QColor>(), theme.statusInk("failing"));
        auto *sentence = item(window->contentItem(), "providerSentence");
        QVERIFY(sentence);
        QCOMPARE(sentence->property("text").toString(), QString("The only call failed."));
        QCOMPARE(sentence->property("color").value<QColor>(), theme.foreground());

        backend.applyStatus(R"({"summary":"1 of 4 providers failing","providers":[{"id":"openai","name":"Codex","pill":"Failing","sentence":"The only call failed.","hint":"Grok is working normally.","switchTo":[{"id":"xai","name":"Grok"}]}]})");
        QTRY_VERIFY(item(window->contentItem(), "switchProvider"));
        QVERIFY(item(window->contentItem(), "switchProvider")->isVisible());
        auto *switchButton = item(window->contentItem(), "switchProvider");
        QVERIFY(QMetaObject::invokeMethod(switchButton, "clicked"));
        QTRY_VERIFY(item(window->contentItem(), "cancelSwitch") && item(window->contentItem(), "cancelSwitch")->isVisible());
        backend.applyStatus(R"({"summary":"1 of 4 providers failing","providers":[{"id":"openai","name":"Codex","pill":"Failing","sentence":"The only call failed."}]})");
        QTRY_VERIFY(item(window->contentItem(), "cancelSwitch") && item(window->contentItem(), "cancelSwitch")->isVisible());
        auto *cancelButton = item(window->contentItem(), "cancelSwitch");
        QVERIFY(QMetaObject::invokeMethod(cancelButton, "clicked"));
        QTRY_VERIFY(!item(window->contentItem(), "cancelSwitch") || !item(window->contentItem(), "cancelSwitch")->isVisible());

        // The caption reads on the accent: black on the fallback yellow.
        auto *button = item(window->contentItem(), "refreshButton");
        QVERIFY(button);
        QCOMPARE(button->property("contentItem").value<QQuickItem *>()->property("color").value<QColor>(),
                 theme.accentForeground());

        backend.setPage("usage");
        backend.setUsageMetric("cost");
        backend.applyUsage(R"({
            "range":"24h","providerFilter":"all","sessionCount":1,
            "totals":{"uncachedInput":1000,"cachedInput":0,"cacheCreation":0,"output":0,"processed":1000},
            "totalCost":{"kind":"priced","usd":0.1},"unpricedTokens":0,"cacheSavingsUsd":null,
            "vendors":[{"provider":"anthropic","iconId":"claude","sessions":1,"tokens":{"processed":1000},"cost":{"kind":"priced","usd":0.1},"share":1}],
            "series":[],"byType":{"input":{"tokens":1000,"costUsd":0.1},"cacheRead":{"tokens":0,"costUsd":0},"cacheWrite":{"tokens":0,"costUsd":0},"output":{"tokens":0,"costUsd":0}},
            "breakdown":[{"mode":"model","model":"claude-haiku-5-5","provider":"anthropic","tokens":{"processed":1000},"cost":{"kind":"priced","usd":0.1},"sessions":1}],
            "limits":[{"provider":"anthropic","iconId":"claude","status":"ok",
                "session":{"percent":0.04,"resetsIn":"4h 0m","resetsAtLocal":"Dec 16, 2026, 4:00 PM","pace":"under"},
                "weekly":{"percent":0.02,"resetsIn":"2d 4h","resetsAtLocal":"Dec 18, 2026, 4:00 PM","pace":"on"}}]
        })");
        QTRY_VERIFY(item(window->contentItem(), "usagePage")->isVisible());
        auto *headline = item(window->contentItem(), "usageHeadline");
        QVERIFY(headline);
        QCOMPARE(headline->property("text").toString(), QString("$0.10"));
        auto *caption = item(window->contentItem(), "usageCaption");
        QVERIFY(caption);
        QVERIFY(caption->property("text").toString().contains("Usage"));
        QVERIFY(caption->property("text").toString().contains("session"));
        QCOMPARE(caption->property("color").value<QColor>(), theme.secondary());
        QVERIFY(Theme::contrast(theme.secondary(), theme.background()) >= 4.5);
        auto *share = item(window->contentItem(), "usageVendorShare");
        QVERIFY(share);
        QCOMPARE(share->property("color").value<QColor>(), theme.secondary());
        QVERIFY(theme.secondary() != theme.colors().value("muted").value<QColor>());
        backend.setUsageMetric("limits");
        QTRY_VERIFY(item(window->contentItem(), "limitsPanel")->isVisible());
        QTRY_VERIFY(item(window->contentItem(), "resetLine"));
        QVERIFY(item(window->contentItem(), "resetLine")->property("text").toString().contains("resets in"));

        backend.setPage("sessions");
        backend.applySessions(R"({
            "range":"24h","providerFilter":"all","statusFilter":"all","sessionCount":1,"nowMs":1700000000000,
            "sessions":[{
                "id":"anthropic:s1","sessionId":"s1","synthetic":false,"provider":"anthropic","iconId":"claude",
                "model":"claude-haiku-5-5","status":"failed","startMs":0,"lastActivityMs":1000,"durationMs":1000,
                "callCount":1,"errorCount":1,"tokens":{"processed":10},"cost":{"kind":"priced","usd":0.01}
            }]
        })");
        QTRY_VERIFY(item(window->contentItem(), "sessionsPage")->isVisible());
        auto *sessionsHeadline = item(window->contentItem(), "sessionsHeadline");
        QVERIFY(sessionsHeadline);
        QVERIFY(sessionsHeadline->property("text").toString().contains("session"));
        QTRY_VERIFY(item(window->contentItem(), "sessionStatus"));
        QCOMPARE(item(window->contentItem(), "sessionStatus")->property("text").toString(), QString("Failed"));

        QVERIFY(item(window->contentItem(), "sessionRow"));
        backend.openSession("anthropic:s1");
        QCOMPARE(backend.selectedSessionId(), QString("anthropic:s1"));
        backend.applySessionDetail(R"({
            "sessionCount":1,
            "sessions":[{
                "id":"anthropic:s1",
                "provider":"anthropic",
                "iconId":"claude",
                "model":"claude-haiku-5-5",
                "status":"failed",
                "startMs":0,
                "durationMs":1000,
                "callCount":2,
                "errorCount":1,
                "tokens":{"processed":10},
                "cost":{"kind":"priced","usd":0.01},
                "calls":[
                    {"startMs":0,"startOffsetMs":0,"durationMs":200,"model":"claude-haiku-5-5","ok":true,
                     "tokens":{"processed":4},"cost":{"kind":"priced","usd":0.004}},
                    {"startMs":800,"startOffsetMs":800,"durationMs":null,"model":"claude-haiku-5-5","ok":false,
                     "tokens":{"processed":6},"cost":{"kind":"priced","usd":0.006}}
                ]
            }]
        })");
        QTRY_VERIFY(item(window->contentItem(), "sessionBackButton")->isVisible());
        QTRY_VERIFY(item(window->contentItem(), "timelineHeadline"));
        const auto offsets = items(window->contentItem(), "timelineOffset");
        QCOMPARE(offsets.size(), 2);
        QCOMPARE(offsets.at(0)->property("text").toString(), QString("+0ms"));
        QCOMPARE(offsets.at(1)->property("text").toString(), QString("+800ms"));
        const auto bars = items(window->contentItem(), "timelineBar");
        QCOMPARE(bars.size(), 2);
        QVERIFY(bars.at(0)->width() >= 2);
        QVERIFY(bars.at(1)->width() >= 2);
        QVERIFY(bars.at(1)->x() + bars.at(1)->width() <= bars.at(1)->parentItem()->width() + 0.5);

        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_COMPARE(backend.selectedSessionId(), QString());
        QTRY_VERIFY(item(window->contentItem(), "sessionsHeadline")->isVisible());

        auto *help = window->findChild<QObject *>("help");
        QTest::keyClick(window, '?');
        QTRY_VERIFY(help->property("opened").toBool());
        // A Material popup animates out: `opened` drops at once, `visible` after.
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!help->property("visible").toBool());

        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
        QCoreApplication::removeTranslator(&translator);
    }

    void boardHighlightsOnlyTheMetricsWithAVerdict() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        QCoreApplication::installTranslator(&translator);
        Theme theme(dir.path());
        Backend backend;

        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));

        backend.applyStatus(R"({
            "summary":"1 of 2 providers failing",
            "providers":[
                {"id":"openai","name":"Codex","state":"failing","pill":"Failing","sentence":"4 of 10 calls failed.","metrics":{"calls":10,"errorRate":"40%","median":"1.2 s","slow":"2.1 s","lastSeen":"just now","severity":{"errorRate":"urgent","slow":"warning"}}},
                {"id":"anthropic","name":"Claude","state":"normal","pill":"Normal","sentence":"Replies take 1.0 s, normally 1.0 s.","metrics":{"calls":10,"errorRate":"0%","median":"1.0 s","slow":"1.0 s","lastSeen":"just now","severity":{"errorRate":null,"slow":null}}}
            ]
        })");
        QTRY_COMPARE(items(window->contentItem(), "providerCard").size(), 2);

        const auto checkValue = [&](const QString &objectName, const QString &text, const QColor &ink, bool bold) {
            QQuickItem *found = nullptr;
            for (auto *candidate : items(window->contentItem(), objectName))
                if (candidate->property("text").toString() == text)
                    found = candidate;
            QVERIFY2(found, qPrintable(objectName + " " + text));
            QCOMPARE(found->property("color").value<QColor>(), ink);
            QCOMPARE(found->property("font").value<QFont>().bold(), bold);
            QVERIFY(contrastRatio(ink, theme.background()) >= 4.5);
        };
        checkValue("providerErrorRate", "40%", theme.severityInk("urgent"), true);
        checkValue("providerSlow", "2.1 s", theme.severityInk("warning"), true);
        checkValue("providerMedian", "1.2 s", theme.foreground(), false);
        checkValue("providerErrorRate", "0%", theme.foreground(), false);
        checkValue("providerSlow", "1.0 s", theme.foreground(), false);
        QVERIFY(theme.severityInk("urgent") != theme.severityInk("warning"));
    }

    void fleetMapHighlightsOnlyTheMetricsWithAVerdict() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));

        backend.applyFleet(R"({
            "at":"2026-12-18T10:00:00.000Z","window":"15m","title":"Fleet","summary":"1 of 1 providers failing",
            "state":"failing","severity":"urgent","dot":{"color":"urgent","hollow":false},
            "totals":{"calls":10,"errors":4},
            "providers":[{"id":"openai","name":"Codex","maker":"OpenAI","model":"gpt-5.5","state":"failing","pill":"Failing",
                "dot":{"color":"urgent","hollow":false},"sentence":"4 of 10 calls failed.","status":null,"learning":null,"activeSessions":0,
                "metrics":{"calls":10,"errorRate":"40%","median":"1.2 s","slow":"2.1 s","lastSeen":"just now","severity":{"errorRate":"urgent","slow":"warning"}}}],
            "sessions":{"counts":{"running":0,"stuck":0,"finished":0,"failed":0},"activeCount":0,"active":[]},
            "activity":[]
        })");
        backend.setPage("fleet");
        QTRY_COMPARE(items(window->contentItem(), "fleetProvider").size(), 1);

        const auto checkValue = [&](const QString &text, const QColor &ink, bool bold) {
            QQuickItem *found = nullptr;
            for (auto *candidate : items(window->contentItem(), "fleetMetricValue"))
                if (candidate->property("text").toString() == text)
                    found = candidate;
            QVERIFY2(found, qPrintable(text));
            QCOMPARE(found->property("color").value<QColor>(), ink);
            QCOMPARE(found->property("font").value<QFont>().bold(), bold);
        };
        checkValue("40%", theme.severityInk("urgent"), true);
        checkValue("2.1 s", theme.severityInk("warning"), true);
        checkValue("1.2 s", theme.foreground(), false);
        checkValue("10", theme.foreground(), false);
    }

    void secondaryTextClearsContrast() {
        QTemporaryDir dark;
        Theme fallback(dark.path());
        QCOMPARE(fallback.background(), QColor("#0e0e10"));
        const QColor muted = fallback.colors().value("muted").value<QColor>();
        QCOMPARE(muted, QColor("#5c5c66"));
        QVERIFY(Theme::contrast(muted, fallback.background()) < 4.5);
        QCOMPARE(fallback.secondary(), QColor("#e0af68"));
        QVERIFY(Theme::contrast(fallback.secondary(), fallback.background()) >= 4.5);
        QVERIFY(fallback.textReadsOn(QColor("#3a3a40")));

        QTemporaryDir matte;
        QVERIFY(QDir(matte.path()).mkpath("theme"));
        QVERIFY(write(matte.path() + "/theme/colors.toml",
                      "accent = \"#e68e0d\"\n"
                      "foreground = \"#bebebe\"\n"
                      "background = \"#121212\"\n"
                      "selection_background = \"#515151\"\n"
                      "color0 = \"#333333\"\n"
                      "color1 = \"#D35F5F\"\n"
                      "color2 = \"#FFC107\"\n"
                      "color3 = \"#b91c1c\"\n"
                      "color4 = \"#e68e0d\"\n"
                      "color5 = \"#D35F5F\"\n"
                      "color6 = \"#bebebe\"\n"
                      "color7 = \"#bebebe\"\n"
                      "color8 = \"#8a8a8d\"\n"));
        Theme matteBlack(matte.path());
        QVERIFY(!matteBlack.light());
        QCOMPARE(matteBlack.colors().value("yellow").value<QColor>(), QColor("#b91c1c"));
        QVERIFY(Theme::contrast(matteBlack.colors().value("yellow").value<QColor>(), matteBlack.background()) < 4.5);
        QCOMPARE(matteBlack.secondary(), QColor("#8a8a8d"));
        QVERIFY(Theme::contrast(matteBlack.secondary(), matteBlack.background()) >= 4.5);
        QVERIFY(matteBlack.secondary() != matteBlack.colors().value("yellow").value<QColor>());
        QVERIFY(!matteBlack.textReadsOn(QColor("#515151")));
        QVERIFY(matteBlack.textReadsOn(matteBlack.background()));
        QVERIFY(matteBlack.vendorMark("anthropic") != QColor("#b91c1c"));
        QSet<QRgb> matteVendors;
        for (const QString &provider : {QString("anthropic"), QString("xai"), QString("openai"), QString("google")}) {
            const QColor mark = matteBlack.vendorMark(provider);
            QVERIFY(Theme::contrast(mark, matteBlack.background()) >= 3.0);
            matteVendors.insert(mark.rgb());
        }
        QCOMPARE(matteVendors.size(), 4);

        // The gallery names Matte Black's muted role as color0. Yellow still fails,
        // so the label falls through to the accent rather than that dark red.
        QVERIFY(write(matte.path() + "/theme/colors.toml",
                      "accent = \"#e68e0d\"\n"
                      "foreground = \"#bebebe\"\n"
                      "background = \"#121212\"\n"
                      "muted = \"#333333\"\n"
                      "color1 = \"#D35F5F\"\n"
                      "color2 = \"#FFC107\"\n"
                      "color3 = \"#b91c1c\"\n"
                      "color4 = \"#e68e0d\"\n"
                      "color5 = \"#D35F5F\"\n"
                      "color6 = \"#bebebe\"\n"
                      "color7 = \"#bebebe\"\n"));
        Theme matteDim(matte.path());
        QVERIFY(Theme::contrast(matteDim.colors().value("muted").value<QColor>(), matteDim.background()) < 4.5);
        QVERIFY(Theme::contrast(matteDim.colors().value("yellow").value<QColor>(), matteDim.background()) < 4.5);
        QCOMPARE(matteDim.secondary(), QColor("#e68e0d"));
        QVERIFY(Theme::contrast(matteDim.secondary(), matteDim.background()) >= 4.5);

        QTemporaryDir lightDir;
        QVERIFY(QDir(lightDir.path()).mkpath("theme"));
        QVERIFY(write(lightDir.path() + "/theme/colors.toml",
                      "mode = \"light\"\n"
                      "background = \"#f7f5f0\"\n"
                      "foreground = \"#1c1c1c\"\n"
                      "accent = \"#FFD60A\"\n"
                      "yellow = \"#f6e05e\"\n"
                      "muted = \"#d5d5dc\"\n"));
        Theme light(lightDir.path());
        QVERIFY(light.light());
        QVERIFY(Theme::contrast(light.colors().value("accent").value<QColor>(), light.background()) < 4.5);
        QVERIFY(Theme::contrast(light.colors().value("yellow").value<QColor>(), light.background()) < 4.5);
        QVERIFY(Theme::contrast(light.colors().value("muted").value<QColor>(), light.background()) < 4.5);
        QCOMPARE(light.secondary(), light.foreground());
        QVERIFY(Theme::contrast(light.secondary(), light.background()) >= 4.5);

        QVERIFY(write(lightDir.path() + "/theme/colors.toml",
                      "mode = \"light\"\n"
                      "background = \"#f7f5f0\"\n"
                      "foreground = \"#1c1c1c\"\n"
                      "accent = \"#FFD60A\"\n"
                      "yellow = \"#f6e05e\"\n"
                      "muted = \"#3f3f46\"\n"));
        Theme lightMuted(lightDir.path());
        QVERIFY(lightMuted.light());
        QCOMPARE(lightMuted.secondary(), QColor("#3f3f46"));
        QVERIFY(lightMuted.secondary() != lightMuted.accent());
        QVERIFY(Theme::contrast(lightMuted.secondary(), lightMuted.background()) >= 4.5);

        QSet<QRgb> vendors;
        for (const QString &provider : {QString("anthropic"), QString("xai"), QString("openai"), QString("google")}) {
            const QColor mark = fallback.vendorMark(provider);
            QVERIFY(Theme::contrast(mark, fallback.background()) >= 3.0);
            vendors.insert(mark.rgb());
        }
        QCOMPARE(vendors.size(), 4);
        QCOMPARE(fallback.vendorMark("anthropic"), QColor("#ff9e64"));
        QCOMPARE(fallback.vendorMark("xai"), QColor("#7aa2f7"));
        QCOMPARE(fallback.vendorMark("openai"), QColor("#9ece6a"));
        QCOMPARE(fallback.vendorMark("google"), QColor("#f7768e"));

        QSet<QRgb> types;
        for (int i = 0; i < 4; ++i) {
            const QColor mark = fallback.typeMark(i);
            QVERIFY(Theme::contrast(mark, fallback.background()) >= 3.0);
            types.insert(mark.rgb());
        }
        QCOMPARE(types.size(), 4);
        QCOMPARE(fallback.typeMark(0), QColor("#7dcfff"));
        QCOMPARE(fallback.typeMark(1), QColor("#bb9af7"));
        QCOMPARE(fallback.typeMark(2), QColor("#e0af68"));
        QCOMPARE(fallback.typeMark(3), QColor("#ff9e64"));
    }

    void usageBreakdownMatchesVendorColors() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));

        backend.setPage("usage");
        backend.setUsageMetric("cost");
        backend.applyUsage(R"({
            "range":"24h","providerFilter":"all","sessionCount":42,
            "totals":{"uncachedInput":2100000,"cachedInput":2800000,"cacheCreation":900000,"output":1424868,"processed":7224868},
            "totalCost":{"kind":"priced","usd":7.68},
            "costPresentation":{"headlineKind":"api","primaryLabel":"API spend","usd":7.68,"costKind":"priced","partial":true,"unpricedTokens":84000},
            "unpricedTokens":84000,"cacheSavingsUsd":1.12,
            "vendors":[
                {"provider":"anthropic","iconId":"claude","sessions":18,"tokens":{"processed":4623916},"cost":{"kind":"priced","usd":4.92},"costPresentation":{"primaryKind":"api","usd":4.92},"share":0.64,"costShare":0.64},
                {"provider":"google","iconId":"gemini","sessions":9,"tokens":{"processed":1300476},"cost":{"kind":"priced","usd":1.38},"costPresentation":{"primaryKind":"api","usd":1.38},"share":0.18,"costShare":0.18},
                {"provider":"openai","iconId":"codex","sessions":11,"tokens":{"processed":867000},"cost":{"kind":"priced","usd":0.92},"costPresentation":{"primaryKind":"api","usd":0.92},"share":0.12,"costShare":0.12},
                {"provider":"xai","iconId":"grok","sessions":4,"tokens":{"processed":433476},"cost":{"kind":"priced","usd":0.46},"costPresentation":{"primaryKind":"api","usd":0.46},"share":0.06,"costShare":0.06}
            ],
            "series":[
                {"startMs":1765992000000,"byProvider":{"anthropic":{"tokens":400000,"costUsd":0.40},"google":{"tokens":100000,"costUsd":0.10},"openai":{"tokens":80000,"costUsd":0.08},"xai":{"tokens":40000,"costUsd":0.04}}},
                {"startMs":1765995600000,"byProvider":{"anthropic":{"tokens":380000,"costUsd":0.38},"xai":{"tokens":20000,"costUsd":null}}}
            ],
            "byType":{"input":{"tokens":2100000,"costUsd":1.31},"cacheRead":{"tokens":2800000,"costUsd":1.93},"cacheWrite":{"tokens":900000,"costUsd":2.49},"output":{"tokens":1424868,"costUsd":1.95}},
            "breakdown":[
                {"mode":"model","model":"claude-opus-5-5","provider":"anthropic","tokens":{"processed":3200000},"cost":{"kind":"priced","usd":3.40},"sessions":3},
                {"mode":"model","model":"experimental-next","provider":"google","tokens":{"processed":84000},"cost":{"kind":"unpriced"},"unpricedTokens":84000,"sessions":1},
                {"mode":"model","model":"grok-4.7","provider":"xai","tokens":{"processed":433476},"cost":{"kind":"priced","usd":0.46},"sessions":2}
            ],
            "limits":[]
        })");

        QTRY_VERIFY(item(window->contentItem(), "usageHero")->isVisible());
        QCOMPARE(item(window->contentItem(), "usageHeadline")->property("text").toString(), QString("$7.68"));
        const QString caption = item(window->contentItem(), "usageCaption")->property("text").toString();
        QVERIFY(caption.contains("API estimate"));
        QVERIFY(caption.contains("84,000") || caption.contains("84000"));
        QVERIFY(caption.contains("unpriced"));
        QCOMPARE(item(window->contentItem(), "usageCaption")->property("color").value<QColor>(), theme.secondary());
        QCOMPARE(item(window->contentItem(), "usageChartTitle")->property("color").value<QColor>(), theme.secondary());
        QCOMPARE(item(window->contentItem(), "usageChartTitle")->property("text").toString(), QString("Hourly cost"));

        const auto ticks = items(window->contentItem(), "usageAxisTick");
        QCOMPARE(ticks.size(), 3);
        for (auto *tick : ticks) {
            QVERIFY(!tick->property("text").toString().isEmpty());
            QCOMPARE(tick->property("color").value<QColor>(), theme.secondary());
        }
        QVERIFY(!items(window->contentItem(), "usageAxisLabel").isEmpty());

        const auto swatches = items(window->contentItem(), "usageVendorSwatch");
        QCOMPARE(swatches.size(), 4);
        QSet<QRgb> swatchHues;
        for (auto *swatch : swatches) {
            const QString provider = swatch->property("providerId").toString();
            const QColor color = swatch->property("color").value<QColor>();
            QCOMPARE(color, theme.vendorMark(provider));
            QVERIFY(Theme::contrast(color, theme.background()) >= 3.0);
            swatchHues.insert(color.rgb());
        }
        QCOMPARE(swatchHues.size(), 4);
        QCOMPARE(items(window->contentItem(), "usageVendorShare").first()->property("color").value<QColor>(), theme.secondary());
        QCOMPARE(items(window->contentItem(), "usageTotalLabel").size(), 5);
        QCOMPARE(items(window->contentItem(), "usageTotalLabel").first()->property("color").value<QColor>(), theme.secondary());

        const auto segments = items(window->contentItem(), "usageTypeSegment");
        QCOMPARE(segments.size(), 4);
        QSet<QRgb> typeHues;
        for (int i = 0; i < segments.size(); ++i) {
            const QColor color = segments.at(i)->property("color").value<QColor>();
            QCOMPARE(color, theme.typeMark(i));
            typeHues.insert(color.rgb());
        }
        QCOMPARE(typeHues.size(), 4);
        QCOMPARE(item(window->contentItem(), "usageTypeTitle")->property("text").toString(), QString("Cost by type"));

        const auto bars = items(window->contentItem(), "usageModelBar");
        QCOMPARE(bars.size(), 3);
        QTRY_VERIFY(bars.at(0)->width() > 1.0);
        for (auto *bar : bars) {
            QCOMPARE(bar->property("color").value<QColor>(), theme.vendorMark(bar->property("providerId").toString()));
            if (bar->property("providerId").toString() == QString("google"))
                QVERIFY(bar->width() < 1.0);
        }
        bool sawUnpriced = false;
        for (auto *cost : items(window->contentItem(), "usageModelCost"))
            if (cost->property("text").toString().contains("unpriced"))
                sawUnpriced = true;
        QVERIFY(sawUnpriced);

        auto *chart = item(window->contentItem(), "usageChart");
        QVERIFY(chart->setProperty("focusedBucket", 0));
        QTRY_VERIFY(item(window->contentItem(), "usageChartTip")->isVisible());
        const QString tip = item(window->contentItem(), "usageChartTip")->property("text").toString();
        QVERIFY(tip.contains("Claude"));
        QVERIFY(tip.contains("Total"));
        QCOMPARE(item(window->contentItem(), "usageView")->property("chartTipFill").value<QColor>(),
                 theme.colors().value("selection").value<QColor>());
        QVERIFY(chart->setProperty("focusedBucket", 1));
        const QString partialTip = item(window->contentItem(), "usageChartTip")->property("text").toString();
        QVERIFY(partialTip.contains("unpriced"));
        QVERIFY(partialTip.contains("Total"));
        QVERIFY(partialTip.contains("$"));

        auto *byHour = item(window->contentItem(), "breakdownBuckets");
        QVERIFY(byHour);
        QVERIFY(QMetaObject::invokeMethod(byHour, "clicked"));
        QTRY_COMPARE(items(window->contentItem(), "usageBucketRow").size(), 2);
        const auto bucketSegments = items(window->contentItem(), "usageBucketSegment");
        QVERIFY(bucketSegments.size() >= 2);
        for (auto *segment : bucketSegments)
            QCOMPARE(segment->property("color").value<QColor>(), theme.vendorMark(segment->property("providerId").toString()));

        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usageProviderSummaryFitsItsColumns() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));

        backend.setPage("usage");
        backend.setUsageMetric("cost");
        const QByteArray usage = R"({
            "range":"90d","providerFilter":"all","sessionCount":240,
            "totals":{"uncachedInput":40000000,"cachedInput":60000000,"cacheCreation":4000000,"output":6000000,"processed":110000000},
            "totalCost":{"kind":"priced","usd":50.71},
            "costPresentation":{"headlineKind":"mixed","usd":50.71,"partial":false,"unpricedTokens":0},
            "unpricedTokens":0,"cacheSavingsUsd":3.4,
            "vendors":[
                {"provider":"google","iconId":"gemini","sessions":11,"tokens":{"processed":97755608},"cost":{"kind":"priced","usd":32.06},"costPresentation":{"primaryKind":"api","usd":32.06},"share":0.63,"costShare":0.63},
                {"provider":"xai","iconId":"grok","sessions":8,"tokens":{"processed":11491506},"cost":{"kind":"priced","usd":8.11},"costPresentation":{"primaryKind":"plan","primaryLabel":"SuperGrok"},"share":0.16,"costShare":0.16},
                {"provider":"anthropic","iconId":"claude","sessions":26,"tokens":{"processed":10332024},"cost":{"kind":"priced","usd":7.60},"costPresentation":{"primaryKind":"plan","primaryLabel":"Pro","apiEquivalentUsd":7.60},"share":0.15,"costShare":0.15},
                {"provider":"openai","iconId":"codex","sessions":195,"tokens":{"processed":2793600},"cost":{"kind":"priced","usd":2.94},"costPresentation":{"primaryKind":"plan","primaryLabel":"Plus","apiEquivalentUsd":2.94},"share":0.06,"costShare":0.06}
            ],
            "series":[{"startMs":1765992000000,"byProvider":{"google":{"tokens":97755608,"costUsd":32.06},"xai":{"tokens":11491506,"costUsd":8.11}}}],
            "byType":{"input":{"tokens":40000000,"costUsd":20.0},"cacheRead":{"tokens":60000000,"costUsd":10.0},"cacheWrite":{"tokens":4000000,"costUsd":10.0},"output":{"tokens":6000000,"costUsd":10.71}},
            "breakdown":[
                {"model":"claude-opus-5-5","provider":"anthropic","tokens":{"processed":3200000},"cost":{"kind":"priced","usd":3.40},"sessions":3},
                {"model":"experimental-next","provider":"google","tokens":{"processed":84000},"cost":{"kind":"unpriced"},"unpricedTokens":84000,"sessions":1}
            ],
            "limits":[]
        })";
        backend.applyUsage(usage);
        QTRY_VERIFY(item(window->contentItem(), "usageHero")->isVisible());

        // A label elides only when its natural text width is wider than its box.
        auto fits = [](QQuickItem *label) { return label->implicitWidth() <= label->width(); };
        auto settle = [&](int width) {
            window->resize(width, 900);
            QTRY_COMPARE(window->width(), qreal(width));
            QTest::qWait(60);
        };
        // Every row's cell starts at the same x and has the same width, so the numbers line up across rows.
        auto columnsAlign = [](const QList<QQuickItem *> &column) {
            for (auto *cell : column) {
                if (cell->width() != column.first()->width()
                    || cell->mapToScene(QPointF(0, 0)).x() != column.first()->mapToScene(QPointF(0, 0)).x())
                    return false;
            }
            return true;
        };

        // Desktop widths keep every name, sessions, tokens and plan/cost label whole. The 1024 and 640 windows
        // may elide, but the columns still line up.
        for (const int width : {1280, 1920, 1024, 640}) {
            settle(width);
            const auto costs = items(window->contentItem(), "usageVendorCost");
            const auto sessions = items(window->contentItem(), "usageVendorSessions");
            const auto shares = items(window->contentItem(), "usageVendorShare");
            const auto tokens = items(window->contentItem(), "usageVendorTokens");
            QCOMPARE(costs.size(), 4);
            QCOMPARE(sessions.size(), 4);
            QCOMPARE(shares.size(), 4);
            QCOMPARE(tokens.size(), 4);
            QVERIFY2(columnsAlign(sessions), qPrintable(QString("sessions misaligned at %1").arg(width)));
            QVERIFY2(columnsAlign(shares), qPrintable(QString("share misaligned at %1").arg(width)));
            QVERIFY2(columnsAlign(tokens), qPrintable(QString("tokens misaligned at %1").arg(width)));
            QVERIFY2(columnsAlign(costs), qPrintable(QString("plan/cost misaligned at %1").arg(width)));
            if (width >= 1280) {
                for (auto *name : items(window->contentItem(), "usageVendorName"))
                    QVERIFY2(fits(name), qPrintable(QString("name elided at %1").arg(width)));
                for (auto *cost : costs)
                    QVERIFY2(fits(cost), qPrintable(QString("%1 elided at %2").arg(cost->property("text").toString()).arg(width)));
                for (auto *cell : sessions)
                    QVERIFY2(fits(cell), qPrintable(QString("%1 elided at %2").arg(cell->property("text").toString()).arg(width)));
                for (auto *model : items(window->contentItem(), "usageModelCost"))
                    QVERIFY2(fits(model), qPrintable(QString("model cost elided at %1").arg(width)));
            }
        }
        // The widths follow new data: a wider session count moves every row's share column in step.
        backend.applyUsage(QByteArray(usage).replace("\"sessions\":195", "\"sessions\":19500000"));
        settle(1280);
        const auto shares = items(window->contentItem(), "usageVendorShare");
        QCOMPARE(shares.size(), 4);
        QVERIFY(columnsAlign(shares));
        QVERIFY(columnsAlign(items(window->contentItem(), "usageVendorSessions")));
        QVERIFY(columnsAlign(items(window->contentItem(), "usageVendorCost")));
        QVERIFY(items(window->contentItem(), "usageVendorSessions").first()->width() > 120);

        backend.setUsageMetric("tokens");
        settle(1280);
        const auto tokensCosts = items(window->contentItem(), "usageVendorCost");
        QCOMPARE(tokensCosts.size(), 4);
        QVERIFY(columnsAlign(tokensCosts));
        for (auto *cost : tokensCosts)
            QVERIFY(fits(cost));

        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usageLabelsFollowALightTheme() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml",
                      "mode = \"light\"\n"
                      "background = \"#f7f5f0\"\n"
                      "foreground = \"#1c1c1c\"\n"
                      "accent = \"#FFD60A\"\n"
                      "yellow = \"#f6e05e\"\n"
                      "muted = \"#3f3f46\"\n"
                      "orange = \"#c2410c\"\n"
                      "blue = \"#1d4ed8\"\n"
                      "green = \"#15803d\"\n"
                      "red = \"#b91c1c\"\n"
                      "cyan = \"#0e7490\"\n"
                      "magenta = \"#7e22ce\"\n"));
        Theme theme(dir.path());
        QVERIFY(theme.light());
        QCOMPARE(theme.secondary(), QColor("#3f3f46"));
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));
        backend.setPage("usage");
        backend.applyUsage(R"({
            "range":"7d","sessionCount":2,
            "totals":{"uncachedInput":1,"cachedInput":1,"cacheCreation":1,"output":1,"processed":4},
            "totalCost":{"kind":"priced","usd":1.5},
            "costPresentation":{"headlineKind":"api","usd":1.5,"partial":false,"unpricedTokens":0},
            "cacheSavingsUsd":0,
            "vendors":[{"provider":"anthropic","sessions":2,"tokens":{"processed":4},"cost":{"kind":"priced","usd":1.5},"costPresentation":{"primaryKind":"api","usd":1.5},"share":1,"costShare":1}],
            "series":[{"startMs":1765900000000,"byProvider":{"anthropic":{"tokens":4,"costUsd":1.5}}}],
            "byType":{"input":{"tokens":1,"costUsd":0.4},"cacheRead":{"tokens":1,"costUsd":0.3},"cacheWrite":{"tokens":1,"costUsd":0.5},"output":{"tokens":1,"costUsd":0.3}},
            "breakdown":[{"model":"claude-haiku-5-5","provider":"anthropic","tokens":{"processed":4},"cost":{"kind":"priced","usd":1.5}}],
            "limits":[]
        })");
        QTRY_VERIFY(item(window->contentItem(), "usageCaption"));
        const QColor caption = item(window->contentItem(), "usageCaption")->property("color").value<QColor>();
        QCOMPARE(caption, theme.secondary());
        QCOMPARE(caption, QColor("#3f3f46"));
        QVERIFY(caption != theme.accent());
        QVERIFY(caption != QColor("#f6e05e"));
        QVERIFY(Theme::contrast(caption, theme.background()) >= 4.5);
        QCOMPARE(item(window->contentItem(), "usageChartTitle")->property("text").toString(), QString("Daily cost"));
        QCOMPARE(item(window->contentItem(), "usageVendorSwatch")->property("color").value<QColor>(), theme.vendorMark("anthropic"));
        QVERIFY(Theme::contrast(theme.vendorMark("anthropic"), theme.background()) >= 3.0);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsTableKeepsColumnsAndContrast() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));
        backend.setPage("sessions");
        backend.applySessions(R"({
            "range":"24h","sessionCount":3,"nowMs":1765976400000,
            "sessions":[
                {"id":"xai:s1","provider":"xai","iconId":"grok","model":"grok-4.7","status":"finished","startMs":1765976340000,"durationMs":1000,"errorCount":0,"tokens":{"processed":14362},"cost":{"kind":"priced","usd":0.04}},
                {"id":"anthropic:s2","provider":"anthropic","iconId":"claude","model":"claude-sonnet-5-5","status":"finished","startMs":1765975000000,"durationMs":165000,"errorCount":0,"tokens":{"processed":944651},"cost":{"kind":"priced","usd":1.84}},
                {"id":"openai:s3","provider":"openai","iconId":"codex","model":"gpt-6.3-astra","status":"failed","startMs":1765972000000,"durationMs":2000,"errorCount":2,"tokens":{"processed":8804},"cost":{"kind":"priced","usd":0.02}}
            ]
        })");
        QTRY_VERIFY(item(window->contentItem(), "sessionTable"));
        const auto headers = items(window->contentItem(), "sessionColumnHeader");
        QCOMPARE(headers.size(), 8);
        const QStringList headerText{QString("Provider"), QString("Model"), QString("Status"), QString("Started"),
                                      QString("Duration"), QString("Tokens"), QString("Cost"), QString("Errors")};
        for (int i = 0; i < headers.size(); ++i) {
            QCOMPARE(headers.at(i)->property("text").toString(), headerText.at(i));
            QCOMPARE(headers.at(i)->property("color").value<QColor>(), theme.secondary());
            QVERIFY(Theme::contrast(theme.secondary(), theme.background()) >= 4.5);
        }
        const QColor muted = theme.colors().value("muted").value<QColor>();
        QVERIFY(Theme::contrast(muted, theme.background()) < 4.5);

        const auto models = items(window->contentItem(), "sessionModel");
        const auto started = items(window->contentItem(), "sessionStarted");
        const auto statuses = items(window->contentItem(), "sessionStatus");
        const auto errors = items(window->contentItem(), "sessionErrors");
        QCOMPARE(models.size(), 3);
        QCOMPARE(started.size(), 3);
        QCOMPARE(models.at(0)->x(), models.at(1)->x());
        QCOMPARE(models.at(0)->width(), models.at(1)->width());
        QCOMPARE(started.at(0)->x(), started.at(2)->x());
        QCOMPARE(started.at(0)->width(), started.at(2)->width());
        for (auto *cell : started) {
            QVERIFY(cell->property("text").toString() != QString("unknown"));
            QVERIFY(!cell->property("truncated").toBool());
            QVERIFY(cell->implicitWidth() <= cell->width() + 1.0);
            QCOMPARE(cell->property("color").value<QColor>(), theme.foreground());
            QVERIFY(Theme::contrast(theme.foreground(), theme.background()) >= 4.5);
        }
        QCOMPARE(statuses.at(0)->property("text").toString(), QString("Finished"));
        QCOMPARE(statuses.at(0)->property("color").value<QColor>(), theme.secondary());
        QVERIFY(statuses.at(0)->property("color").value<QColor>() != muted);
        QCOMPARE(errors.at(0)->property("text").toString(), QString("0"));
        QCOMPARE(errors.at(0)->property("color").value<QColor>(), theme.foreground());
        QCOMPARE(items(window->contentItem(), "sessionDuration").first()->property("horizontalAlignment").toInt(),
                 int(Qt::AlignRight));
        QCOMPARE(item(window->contentItem(), "sessionsView")->property("sessionHoverFill").value<QColor>(),
                 theme.colors().value("selection").value<QColor>());
        auto *sessionItem = items(window->contentItem(), "sessionItem").first();
        QVERIFY(QMetaObject::invokeMethod(sessionItem, "forceActiveFocus"));
        auto *focusMark = items(window->contentItem(), "sessionFocusMark").first();
        QTRY_VERIFY(focusMark->isVisible());
        QCOMPARE(focusMark->property("color").value<QColor>(), theme.foreground());
        QVERIFY(Theme::contrast(theme.foreground(), theme.background()) >= 4.5);
        window->resize(1400, 720);
        auto *scroll = item(window->contentItem(), "sessionScroll");
        QVERIFY(scroll);
        QTRY_VERIFY(scroll->property("availableWidth").toDouble() >= item(window->contentItem(), "sessionsView")->property("columnFloor").toInt());
        QVERIFY(scroll->property("contentWidth").toDouble() <= scroll->property("availableWidth").toDouble() + 1.0);

        QTemporaryDir lightDir;
        QVERIFY(QDir(lightDir.path()).mkpath("theme"));
        QVERIFY(write(lightDir.path() + "/theme/colors.toml",
                      "mode = \"light\"\n"
                      "background = \"#f7f5f0\"\n"
                      "foreground = \"#1c1c1c\"\n"
                      "accent = \"#FFD60A\"\n"
                      "yellow = \"#f6e05e\"\n"
                      "muted = \"#3f3f46\"\n"
                      "red = \"#b91c1c\"\n"
                      "green = \"#15803d\"\n"));
        Theme light(lightDir.path());
        Backend lightBackend;
        QQmlApplicationEngine lightEngine;
        connect(&lightEngine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        lightEngine.rootContext()->setContextProperty("translator", nullptr);
        lightEngine.rootContext()->setContextProperty("theme", &light);
        lightEngine.rootContext()->setContextProperty("backend", &lightBackend);
        lightEngine.rootContext()->setContextProperty("preferences", defaultPreferences());
        lightEngine.load(QUrl("qrc:/Main.qml"));
        auto *lightWindow = qobject_cast<QQuickWindow *>(lightEngine.rootObjects().first());
        QVERIFY(lightWindow);
        QVERIFY(QTest::qWaitForWindowExposed(lightWindow));
        lightBackend.setPage("sessions");
        lightBackend.applySessions(R"({
            "range":"24h","sessionCount":1,
            "sessions":[{"id":"xai:s1","provider":"xai","model":"grok-4.7","status":"finished","startMs":1765976340000,"durationMs":1000,"errorCount":0,"tokens":{"processed":10},"cost":{"kind":"priced","usd":0.01}}]
        })");
        QTRY_VERIFY(item(lightWindow->contentItem(), "sessionStatus"));
        const QColor finished = item(lightWindow->contentItem(), "sessionStatus")->property("color").value<QColor>();
        QCOMPARE(finished, light.secondary());
        QCOMPARE(finished, QColor("#3f3f46"));
        QVERIFY(finished != light.accent());
        QVERIFY(Theme::contrast(finished, light.background()) >= 4.5);
        const QColor stamp = item(lightWindow->contentItem(), "sessionStarted")->property("color").value<QColor>();
        QCOMPARE(stamp, light.foreground());
        QVERIFY(Theme::contrast(stamp, light.background()) >= 4.5);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void planHeroFollowsTheCatalog() {
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "da\n"));
        QVERIFY(write(dir.path() + "/da.json", R"({"Plan usage": "Abonnementsforbrug"})"));
        Translator translator(dir.path() + "/language", dir.path());
        QCoreApplication::installTranslator(&translator);
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));
        backend.setPage("usage");
        backend.applyUsage(R"({
            "range":"24h","sessionCount":2,
            "totals":{"processed":10,"uncachedInput":10,"cachedInput":0,"cacheCreation":0,"output":0},
            "totalCost":{"kind":"priced","usd":1.25},
            "costPresentation":{"headlineKind":"plan","primaryLabel":"Plan usage","usd":null,"apiEquivalentUsd":1.25,"partial":false,"unpricedTokens":0},
            "vendors":[],"series":[],"byType":{},"breakdown":[],"limits":[]
        })");
        QTRY_COMPARE(item(window->contentItem(), "usageHeadline")->property("text").toString(),
                     QString("Abonnementsforbrug"));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
        QCoreApplication::removeTranslator(&translator);
    }

    void boardTextReadsOnItsSurface() {
        QTemporaryDir icons;
        QVERIFY(icons.isValid());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        RestoreEnv assets("FLEET_HEALTH_ICON_ASSETS", icons.path().toUtf8());
        const QList<QPair<QString, QByteArray>> themes{
            {"fallback", {}},
            {"matte-black",
             "mode = \"dark\"\n"
             "accent = \"#e68e0d\"\n"
             "foreground = \"#bebebe\"\n"
             "background = \"#121212\"\n"
             "selection_background = \"#515151\"\n"
             "color0 = \"#333333\"\n"
             "color1 = \"#D35F5F\"\n"
             "color2 = \"#FFC107\"\n"
             "color3 = \"#b91c1c\"\n"
             "color4 = \"#e68e0d\"\n"
             "color5 = \"#D35F5F\"\n"
             "color6 = \"#bebebe\"\n"
             "color7 = \"#bebebe\"\n"
             "color8 = \"#8a8a8d\"\n"},
            {"tokyo-night",
             "mode = \"dark\"\n"
             "accent = \"#7aa2f7\"\n"
             "foreground = \"#a9b1d6\"\n"
             "background = \"#1a1b26\"\n"
             "selection_background = \"#7aa2f7\"\n"
             "color1 = \"#f7768e\"\n"
             "color2 = \"#9ece6a\"\n"
             "color3 = \"#e0af68\"\n"
             "color7 = \"#787c99\"\n"
             "color8 = \"#444b6a\"\n"},
            {"miasma",
             "mode = \"dark\"\n"
             "accent = \"#78824b\"\n"
             "foreground = \"#c2c2b0\"\n"
             "background = \"#222222\"\n"
             "selection_background = \"#78824b\"\n"
             "color1 = \"#685742\"\n"
             "color2 = \"#5f875f\"\n"
             "color3 = \"#b36d43\"\n"
             "color7 = \"#d7c483\"\n"
             "color8 = \"#666666\"\n"},
            {"rose-pine",
             "mode = \"light\"\n"
             "accent = \"#56949f\"\n"
             "foreground = \"#575279\"\n"
             "background = \"#faf4ed\"\n"
             "selection_background = \"#dfdad9\"\n"
             "color1 = \"#b4637a\"\n"
             "color2 = \"#286983\"\n"
             "color3 = \"#ea9d34\"\n"
             "color7 = \"#575279\"\n"
             "color8 = \"#9893a5\"\n"},
            {"catppuccin-latte",
             "mode = \"light\"\n"
             "accent = \"#1e66f5\"\n"
             "foreground = \"#4c4f69\"\n"
             "background = \"#eff1f5\"\n"
             "selection_background = \"#dc8a78\"\n"
             "color1 = \"#d20f39\"\n"
             "color2 = \"#40a02b\"\n"
             "color3 = \"#df8e1d\"\n"
             "color7 = \"#5c5f77\"\n"
             "color8 = \"#acb0be\"\n"},
        };
        QStringList problems;
        for (const auto &theme : themes)
            problems += boardContrastProblems(theme.first, theme.second);
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray official = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(official.size(), 24);
        for (const QJsonValue &value : official) {
            const QJsonObject theme = value.toObject();
            problems += boardContrastProblems("official " + theme.value("name").toString(), omarchyColorsToml(theme));
        }
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void fleetBecomesTheFleetMap() {
        Backend backend;
        backend.applyFleet(fleetPayload());
        QCOMPARE(backend.fleetError(), QString());
        QCOMPARE(backend.fleet().value("summary").toString(), QString("1 of 4 providers failing, 1 slower than usual"));
        QCOMPARE(backend.fleet().value("providers").toList().size(), 4);
        QCOMPARE(backend.fleet().value("sessions").toMap().value("activeCount").toInt(), 2);
        QCOMPARE(backend.fleet().value("activity").toList().size(), 2);
    }

    void junkFleetIsAnError() {
        Backend backend;
        backend.applyFleet(fleetPayload());
        backend.applyFleet("not json");
        QCOMPARE(backend.fleetError(), QString("The fleet was not JSON."));
        QVERIFY(!backend.fleetDetail().isEmpty());
        QVERIFY(backend.fleet().isEmpty());
    }

    void replayBecomesTheScrubberRange() {
        Backend backend;
        backend.applyReplay(replayPayload(fleetPayload(), 5, 3));
        QCOMPARE(backend.replayError(), QString());
        QCOMPARE(backend.replayCount(), 5);
        QCOMPARE(backend.replayCursor(), 3);
        QCOMPARE(backend.replayIncidents().size(), 1);
        QCOMPARE(backend.replayIncidents().at(0).toMap().value("name").toString(), QString("flight-1.json"));
        QCOMPARE(backend.replay().value("fleet").toMap().value("summary").toString(),
                 QString("1 of 4 providers failing, 1 slower than usual"));
    }

    void junkReplayIsAnError() {
        Backend backend;
        backend.applyReplay(replayPayload(fleetPayload(), 5, 3));
        backend.applyReplay("[]");
        QCOMPARE(backend.replayError(), QString("The replay was not JSON."));
        QCOMPARE(backend.replayCount(), 0);
        QCOMPARE(backend.replayCursor(), 0);
        QVERIFY(backend.replay().isEmpty());
    }

    void fleetAndReplayRunTheCliWithTheirFlags() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        const QString log = dir.filePath("log");
        QVERIFY(write(script, QByteArray("#!/bin/bash\n"
                                         "echo \"$*\" >> '")
                                  + log.toUtf8()
                                  + "'\n"
                                    "case \"$1\" in\n"
                                    "  fleet) echo '{\"summary\":\"fleet ok\",\"providers\":[]}' ;;\n"
                                    "  replay) echo '{\"range\":{\"count\":5},\"cursor\":5,\"incidents\":[]}' ;;\n"
                                    "esac\n"));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        RestoreEnv bin("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.setPage("fleet");
        backend.reloadFleet();
        QTRY_COMPARE(logLines(log).size(), 1);
        QCOMPARE(logLines(log).at(0), QString("fleet --json --window 15m"));
        QTRY_COMPARE(backend.fleet().value("summary").toString(), QString("fleet ok"));
        backend.setMapWindow("1h");
        QTRY_COMPARE(logLines(log).size(), 2);
        QCOMPARE(logLines(log).at(1), QString("fleet --json --window 1h"));
        QTRY_COMPARE(backend.fleet().value("summary").toString(), QString("fleet ok"));

        backend.setPage("replay");
        backend.reloadReplay();
        QTRY_COMPARE(logLines(log).size(), 3);
        QCOMPARE(logLines(log).at(2), QString("replay --window 1h"));
        QTRY_COMPARE(backend.replayCount(), 5);
        backend.setReplayIncident("flight-1.json");
        QTRY_COMPARE(logLines(log).size(), 4);
        QCOMPARE(logLines(log).at(3), QString("replay --window 1h --incident flight-1.json"));
        QTRY_COMPARE(backend.replayCount(), 5);
        backend.setReplayCursor(2);
        QTRY_COMPARE(logLines(log).size(), 5);
        QCOMPARE(logLines(log).at(4), QString("replay --window 1h --incident flight-1.json --cursor 2"));
        backend.setReplayCursor(5);
        QTRY_COMPARE(logLines(log).size(), 6);
        QCOMPARE(logLines(log).at(5), QString("replay --window 1h --incident flight-1.json"));
        QTRY_COMPARE(backend.replayCount(), 5);
    }

    void fleetAndReplayFailuresAreReadable() {
        QTemporaryDir dir;
        const QString script = dir.filePath("health");
        QVERIFY(write(script, QByteArray("#!/bin/bash\necho \"boom $1\" >&2\nexit 3\n")));
        QVERIFY(QFile::setPermissions(script, QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner));
        RestoreEnv bin("FLEET_HEALTH_BIN", script.toUtf8());

        Backend backend;
        backend.reloadFleet();
        QTRY_COMPARE(backend.fleetError(), QString("Could not read the fleet."));
        QCOMPARE(backend.fleetDetail(), QString("boom fleet"));
        backend.reloadReplay();
        QTRY_COMPARE(backend.replayError(), QString("Could not replay the fleet."));
        QCOMPARE(backend.replayDetail(), QString("boom replay"));
    }

    void fleetAndReplayRenderTheirState() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));

        backend.applyFleet(fleetPayload());
        backend.setPage("fleet");
        QTRY_COMPARE(items(window->contentItem(), "fleetProvider").size(), 4);
        QCOMPARE(item(window->contentItem(), "fleetSummary")->property("text").toString(),
                 QString("1 of 4 providers failing, 1 slower than usual"));
        QStringList pills;
        for (auto *pill : items(window->contentItem(), "fleetPill"))
            if (effectivelyVisible(pill))
                pills << pill->property("text").toString();
        QCOMPARE(pills, QStringList({"Failing", "Slower than usual", "Still learning", "Normal"}));
        QStringList statuses;
        for (auto *status : items(window->contentItem(), "fleetSessionStatus"))
            if (effectivelyVisible(status))
                statuses << status->property("text").toString();
        QCOMPARE(statuses, QStringList({"Running", "Stuck"}));
        QStringList outcomes;
        for (auto *outcome : items(window->contentItem(), "fleetActivityOutcome"))
            if (effectivelyVisible(outcome))
                outcomes << outcome->property("text").toString();
        QCOMPARE(outcomes, QStringList({"Failed", "OK"}));
        int canaries = 0;
        for (auto *canary : items(window->contentItem(), "fleetActivityCanary"))
            if (effectivelyVisible(canary))
                ++canaries;
        QCOMPARE(canaries, 1);
        QCOMPARE(items(window->contentItem(), "fleetSession").size(), 2);

        backend.applyFleet("{");
        QTRY_VERIFY(effectivelyVisible(item(window->contentItem(), "fleetError")));
        QCOMPARE(item(window->contentItem(), "fleetError")->property("text").toString(), QString("The fleet was not JSON."));
        QVERIFY(!effectivelyVisible(item(window->contentItem(), "fleetEmpty")));

        backend.applyFleet(R"({"summary":"Nothing reporting","providers":[],"sessions":{"active":[]},"activity":[]})");
        QTRY_VERIFY(effectivelyVisible(item(window->contentItem(), "fleetNoProviders")));
        QVERIFY(effectivelyVisible(item(window->contentItem(), "fleetSessionsEmpty")));
        QVERIFY(effectivelyVisible(item(window->contentItem(), "fleetActivityEmpty")));

        backend.setPage("replay");
        backend.applyReplay(replayPayload(fleetPayload(), 5, 3));
        QTRY_VERIFY(effectivelyVisible(item(window->contentItem(), "replayPosition")));
        QVERIFY(item(window->contentItem(), "replayPosition")->property("text").toString().startsWith("Cursor 3 of 5"));
        auto *scrubber = item(window->contentItem(), "replayScrubber");
        QVERIFY(scrubber);
        QCOMPARE(scrubber->property("value").toDouble(), 3.0);
        QCOMPARE(scrubber->property("to").toDouble(), 5.0);
        auto *incidents = item(window->contentItem(), "replayIncident");
        QVERIFY(incidents);
        QCOMPARE(incidents->property("count").toInt(), 2);
        int shownCards = 0;
        for (auto *card : items(window->contentItem(), "fleetProvider"))
            if (effectivelyVisible(card))
                ++shownCards;
        QCOMPARE(shownCards, 4);

        const auto shown = [&](const QString &name) {
            for (auto *found : items(window->contentItem(), name))
                if (effectivelyVisible(found))
                    return found;
            return static_cast<QQuickItem *>(nullptr);
        };
        backend.applyReplay(replayPayload({}, 0, 0));
        QTRY_VERIFY(shown("fleetEmpty") != nullptr);
        QVERIFY(item(window->contentItem(), "replayPosition")->property("text").toString().startsWith("Cursor 0 of 0"));
        QCOMPARE(scrubber->property("to").toDouble(), 0.0);

        backend.applyReplay("{");
        QTRY_VERIFY(effectivelyVisible(item(window->contentItem(), "replayError")));
        QCOMPARE(item(window->contentItem(), "replayError")->property("text").toString(), QString("The replay was not JSON."));
        QVERIFY(shown("fleetEmpty") == nullptr);
    }

    void fleetKeepsProviderOrderAcrossWindows() {
        if (QStandardPaths::findExecutable("node").isEmpty())
            QSKIP("node is not on PATH");
        const QString cli = QFINDTESTDATA("../../../packages/health/src/main.js");
        QVERIFY(!cli.isEmpty());
        QTemporaryDir dir;
        const qint64 now = QDateTime::currentMSecsSinceEpoch();
        QByteArray store;
        auto add = [&](const char *provider, const char *model, bool ok, qint64 agoMs) {
            QJsonObject call{{"provider", provider}, {"model", model}, {"ok", ok},
                             {"at", QDateTime::fromMSecsSinceEpoch(now - agoMs, QTimeZone::UTC).toString(Qt::ISODateWithMs)},
                             {"durationMs", ok ? QJsonValue(1000) : QJsonValue()}, {"ttftMs", QJsonValue()},
                             {"costUsd", 0.01}, {"sessionId", QJsonValue()}, {"canary", false}};
            store += QJsonDocument(call).toJson(QJsonDocument::Compact) + "\n";
        };
        // Gemini fails half an hour ago, so it is failing at 1h and 1d. At 15m it has calls in the last 7 days but none
        // in the window, so it is idle. Its order does not change with the state.
        for (int i = 0; i < 5; ++i)
            add("google", "gemini-4-neon", false, 30 * 60000 + i * 1000);
        for (int i = 0; i < 5; ++i)
            add("openai", "gpt-5.5", true, 2 * 60000 + i * 1000);
        QVERIFY(write(dir.filePath("calls.jsonl"), store));
        RestoreEnv bin("FLEET_HEALTH_BIN", cli.toUtf8());
        RestoreEnv storePath("TRACEFLEET_HEALTH_STORE", dir.filePath("calls.jsonl").toUtf8());
        RestoreEnv flight("TRACEFLEET_FLIGHT_DIR", dir.filePath("flight").toUtf8());

        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));
        backend.setPage("fleet");

        auto shownNames = [&]() {
            QStringList names;
            for (auto *name : items(window->contentItem(), "fleetProviderName"))
                if (effectivelyVisible(name))
                    names << name->property("text").toString();
            return names;
        };
        QStringList states;
        for (const QString &span : {QString("15m"), QString("1h"), QString("1d"), QString("15m")}) {
            backend.setMapWindow(span);
            backend.reloadFleet();
            QTRY_COMPARE_WITH_TIMEOUT(backend.property("fleet").toMap().value("window").toString(), span, 15000);
            QTRY_COMPARE(shownNames(), QStringList({"Claude", "Grok", "Codex", "Gemini"}));
            for (const auto &provider : backend.property("fleet").toMap().value("providers").toList())
                if (provider.toMap().value("id").toString() == "google")
                    states << provider.toMap().value("state").toString();
        }
        QCOMPARE(states, QStringList({"idle", "failing", "failing", "idle"}));
    }

    void fleetMetricsLineUpAndClearTheScrollBar() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));
        backend.applyFleet(fleetPayload());
        backend.setPage("fleet");

        const auto left = [](QQuickItem *it) { return it->mapToScene(QPointF(0, 0)).x(); };
        const auto shown = [&](const QString &name) {
            QList<QQuickItem *> found;
            for (auto *it : items(window->contentItem(), name))
                if (effectivelyVisible(it))
                    found << it;
            return found;
        };
        for (const QSize size : {QSize(1280, 900), QSize(1920, 900), QSize(640, 900)}) {
            window->resize(size);
            QTRY_COMPARE(window->width(), qreal(size.width()));
            QTRY_COMPARE(shown("fleetProvider").size(), 4);
            QTRY_VERIFY(shown("fleetMetric").size() == 24 && shown("fleetProvider").first()->width() > size.width() / 2);
            const auto cells = shown("fleetMetric");
            const auto labels = shown("fleetMetricLabel");
            const auto values = shown("fleetMetricValue");
            QCOMPARE(cells.size(), 24);
            QCOMPARE(labels.size(), 24);
            QCOMPARE(values.size(), 24);
            for (int i = 6; i < cells.size(); ++i) {
                const QString where = QString("%1 metric %2 card %3").arg(size.width()).arg(i % 6).arg(i / 6);
                QVERIFY2(left(cells.at(i)) == left(cells.at(i % 6)), qPrintable(where));
                QVERIFY2(cells.at(i)->width() == cells.at(i % 6)->width(), qPrintable(where));
                QVERIFY2(left(labels.at(i)) == left(labels.at(i % 6)), qPrintable(where));
                QVERIFY2(left(values.at(i)) == left(values.at(i % 6)), qPrintable(where));
            }
            for (auto *label : labels)
                QVERIFY2(label->implicitWidth() <= label->width(),
                         qPrintable(label->property("text").toString() + " elided at " + QString::number(size.width())));
        }

        // With no scroll bar the fleet fills the same frame as the tab bar and the Board.
        window->resize(1280, 2000);
        QTRY_COMPARE(window->height(), qreal(2000));
        auto *refresh = item(window->contentItem(), "refreshButton");
        const qreal frameLeft = left(item(window->contentItem(), "boardTab"));
        const qreal frameRight = left(refresh) + refresh->width();
        QTRY_COMPARE(left(shown("fleetProvider").first()) + shown("fleetProvider").first()->width(), frameRight);
        for (auto *card : shown("fleetProvider")) {
            QCOMPARE(left(card), frameLeft);
            QCOMPARE(left(card) + card->width(), frameRight);
        }
        for (auto *time : shown("fleetActivityTime"))
            QCOMPARE(left(time), frameLeft);

        // A short window scrolls, and the cards, pills and durations stop where the scroll bar starts.
        window->resize(1280, 420);
        QTRY_COMPARE(window->height(), qreal(420));
        auto *map = item(window->contentItem(), "fleetMap");
        QTRY_VERIFY(map->property("scrollBarGutter").toReal() > 0);
        const qreal barLeft = left(map) + map->width() - map->property("scrollBarGutter").toReal();
        QTRY_VERIFY(left(shown("fleetProvider").first()) + shown("fleetProvider").first()->width() <= barLeft);
        for (const QString &name : {QString("fleetProvider"), QString("fleetPill"), QString("fleetActivityDuration"),
                                    QString("fleetSessionCalls")})
            for (auto *it : shown(name))
                QVERIFY2(left(it) + it->width() <= barLeft, qPrintable(name));
        for (auto *card : shown("fleetProvider"))
            QCOMPARE(left(card), frameLeft);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void everyPageSharesTheNavFrameAndClearsItsScrollBar_data() {
        QTest::addColumn<int>("textScale");
        QTest::newRow("100%") << 100;
        QTest::newRow("130%") << 130;
    }

    void everyPageSharesTheNavFrameAndClearsItsScrollBar() {
        QFETCH(int, textScale);
        QTemporaryDir dir;
        Theme theme(dir.path());
        Preferences preferences(dir.path() + "/preferences.json");
        preferences.setTextScale(textScale);
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", &preferences);
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));

        QJsonArray cards;
        for (const char *id : {"anthropic", "xai", "openai", "google"})
            cards.append(QJsonObject{{"id", id}, {"name", id}, {"state", "normal"}, {"pill", "Normal"}, {"sentence", "Replies take 1.0 s."},
                                     {"metrics", QJsonObject{{"present", true}, {"calls", 1}, {"errorRate", "0%"}, {"median", "1.0 s"},
                                                             {"slow", "1.0 s"}, {"lastSeen", "just now"}}}});
        backend.applyStatus(QJsonDocument(QJsonObject{{"summary", "All 4 providers normal"}, {"providers", cards}}).toJson());
        QJsonArray models;
        for (int i = 0; i < 12; ++i)
            models.append(QJsonObject{{"model", QString("model-%1").arg(i)}, {"provider", "anthropic"},
                                      {"tokens", QJsonObject{{"processed", 4}}}, {"cost", QJsonObject{{"kind", "priced"}, {"usd", 1.5}}}});
        backend.applyUsage(QJsonDocument(QJsonObject{
            {"range", "7d"}, {"sessionCount", 2}, {"totals", QJsonObject{{"processed", 4}}},
            {"totalCost", QJsonObject{{"kind", "priced"}, {"usd", 1.5}}},
            {"costPresentation", QJsonObject{{"headlineKind", "api"}, {"usd", 1.5}}},
            {"vendors", QJsonArray{QJsonObject{{"provider", "anthropic"}, {"sessions", 2}, {"tokens", QJsonObject{{"processed", 4}}},
                                               {"cost", QJsonObject{{"kind", "priced"}, {"usd", 1.5}}},
                                               {"costPresentation", QJsonObject{{"primaryKind", "api"}, {"usd", 1.5}}},
                                               {"share", 1}, {"costShare", 1}}}},
            {"series", QJsonArray{QJsonObject{{"startMs", 1765900000000.0},
                                              {"byProvider", QJsonObject{{"anthropic", QJsonObject{{"tokens", 4}, {"costUsd", 1.5}}}}}}}},
            {"byType", QJsonObject{}}, {"breakdown", models}, {"limits", QJsonArray{}}}).toJson());
        QJsonArray rows;
        for (int i = 0; i < 12; ++i)
            rows.append(QJsonObject{{"id", QString("xai:s%1").arg(i)}, {"provider", "xai"}, {"iconId", "grok"}, {"model", "grok-4.7"},
                                    {"status", "finished"}, {"startMs", 1765976340000.0}, {"durationMs", 1000}, {"errorCount", 0},
                                    {"tokens", QJsonObject{{"processed", 14362}}}, {"cost", QJsonObject{{"kind", "priced"}, {"usd", 0.04}}}});
        backend.applySessions(QJsonDocument(QJsonObject{{"range", "24h"}, {"sessionCount", 12}, {"nowMs", 1765976400000.0},
                                                        {"sessions", rows}}).toJson());
        backend.applyFleet(fleetPayload());
        backend.applyReplay(replayPayload(fleetPayload(), 5, 3));

        auto *refresh = item(window->contentItem(), "refreshButton");
        const auto left = [](QQuickItem *it) { return it->mapToScene(QPointF(0, 0)).x(); };
        const QList<QPair<QString, QString>> pages{{"board", "boardScroll"}, {"usage", "usageScroll"}, {"sessions", "sessionScroll"},
                                                   {"fleet", "fleetMap"}, {"replay", "replayMap"}};

        // Sessions columns grow with the text; at 130% they fit without sideways scrolling from 1440 px.
        const int wide = textScale == 100 ? 1280 : 1440;
        window->resize(wide, 2400);
        QTRY_COMPARE(window->height(), qreal(2400));
        QTRY_COMPARE(left(refresh) + refresh->width(), qreal(wide - 24));
        const qreal navLeft = left(item(window->contentItem(), "boardTab"));
        const qreal navRight = left(refresh) + refresh->width();
        for (const auto &page : pages) {
            backend.setPage(page.first);
            auto *pageItem = item(window->contentItem(), page.first + "Page");
            QTRY_VERIFY(pageItem->isVisible());
            QTRY_COMPARE(left(pageItem), navLeft);
            QTRY_COMPARE(left(pageItem) + pageItem->width(), navRight);
            auto *scroll = item(pageItem, page.second);
            QVERIFY2(scroll, qPrintable(page.second));
            QTRY_COMPARE(scroll->property("scrollBarGutter").toReal(), 0.0);
            QTRY_COMPARE(left(scroll) + scroll->width(), navRight);
        }

        // A short window scrolls every page, and no row text or box runs under the scroll bar.
        window->resize(wide, 420);
        QTRY_COMPARE(window->height(), qreal(420));
        for (const auto &page : pages) {
            backend.setPage(page.first);
            auto *pageItem = item(window->contentItem(), page.first + "Page");
            QTRY_VERIFY(pageItem->isVisible());
            QQuickItem *scroll = item(pageItem, page.second);
            QVERIFY2(scroll, qPrintable(page.second));
            QTRY_VERIFY2(scroll->property("scrollBarGutter").toReal() > 0, qPrintable(page.first));
            QTest::qWait(60);
            const qreal barLeft = left(scroll) + scroll->width() - scroll->property("scrollBarGutter").toReal();
            QCOMPARE(left(scroll), navLeft);
            auto *content = scroll->property("contentItem").value<QQuickItem *>();
            QVERIFY(content);
            int checked = 0;
            std::function<void(QQuickItem *)> walk = [&](QQuickItem *it) {
                if (!it->isVisible())
                    return;
                const QString type = it->metaObject()->className();
                if ((type.contains("Text") || type.contains("Label") || type.contains("Rectangle")) && it->width() > 0) {
                    ++checked;
                    QVERIFY2(left(it) + it->width() <= barLeft + 0.5,
                             qPrintable(QString("%1 %2 '%3' ends at %4, bar at %5").arg(page.first, type, it->property("text").toString())
                                            .arg(left(it) + it->width()).arg(barLeft)));
                }
                for (auto *child : it->childItems())
                    walk(child);
            };
            walk(content);
            QVERIFY2(checked > 10, qPrintable(page.first));
        }
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void recentActivityAndSessionColumnsLineUp() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));
        window->resize(1280, 1200);

        QByteArray fleet = fleetPayload();
        fleet.replace("\"callCount\":2,", "\"callCount\":9,");
        fleet.replace("\"callCount\":3,", "\"callCount\":23,");
        fleet.replace("\"durationMs\":1200,", "\"durationMs\":25900,");
        fleet.replace("\"durationMs\":null,\"ttftMs\":null,\"canary\":true", "\"durationMs\":9600,\"ttftMs\":null,\"canary\":true");
        backend.applyFleet(fleet);
        backend.applyReplay(replayPayload(fleet, 5, 3));

        const auto left = [](QQuickItem *it) { return it->mapToScene(QPointF(0, 0)).x(); };
        const auto shown = [&](const QString &name) {
            QList<QQuickItem *> found;
            for (auto *it : items(window->contentItem(), name))
                if (effectivelyVisible(it))
                    found << it;
            return found;
        };
        const auto aligned = [&](const QString &name, int count) {
            const auto cells = shown(name);
            if (cells.size() != count)
                return QString("%1: %2 shown").arg(name).arg(cells.size());
            for (auto *cell : cells) {
                if (left(cell) != left(cells.first()) || cell->width() != cells.first()->width())
                    return QString("%1 '%2' at %3 wide %4, first at %5 wide %6").arg(name, cell->property("text").toString())
                        .arg(left(cell)).arg(cell->width()).arg(left(cells.first())).arg(cells.first()->width());
                if (cell->implicitWidth() > cell->width())
                    return QString("%1 '%2' elided").arg(name, cell->property("text").toString());
            }
            return QString();
        };
        const QFont::Tag tnum("tnum");
        for (const QString &page : {QString("fleet"), QString("replay")}) {
            backend.setPage(page);
            QTRY_COMPARE(shown("fleetActivity").size(), 2);
            QTRY_VERIFY(shown("fleetProvider").first()->width() > 640);
            QStringList durations;
            for (auto *duration : shown("fleetActivityDuration"))
                durations << duration->property("text").toString();
            QCOMPARE(durations, QStringList({"25.9 s", "9.6 s"}));
            QStringList calls;
            for (auto *count : shown("fleetSessionCalls"))
                calls << count->property("text").toString();
            QCOMPARE(calls, QStringList({"9 calls", "23 calls"}));
            for (const QString &column : {QString("fleetActivityTime"), QString("fleetActivityOutcome"), QString("fleetActivityDuration"),
                                          QString("fleetSessionStarted"), QString("fleetSessionCalls")}) {
                const QString problem = aligned(column, 2);
                QVERIFY2(problem.isEmpty(), qPrintable(page + " " + problem));
            }
            for (const QString &column : {QString("fleetActivityTime"), QString("fleetActivityDuration"), QString("fleetSessionStarted"),
                                          QString("fleetSessionCalls")})
                QCOMPARE(shown(column).first()->property("font").value<QFont>().featureValue(tnum), quint32(1));
            QCOMPARE(shown("fleetActivityCanary").size(), 1);
        }
    }

    void fleetRowColumnsHoldOutsizedValuesAndALanguageSwitch() {
        struct RestoreLocale {
            QLocale saved;
            ~RestoreLocale() { QLocale::setDefault(saved); }
        } restoreLocale;
        QTemporaryDir dir;
        QVERIFY(write(dir.path() + "/language", "en\n"));
        RestoreEnv omarchy("OMARCHY_PATH", dir.path().toUtf8());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        connect(&translator, &Translator::changed, &engine, &QQmlEngine::retranslate);
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));
        window->resize(1280, 1200);

        QByteArray fleet = fleetPayload();
        fleet.replace("\"callCount\":2,", "\"callCount\":12345,");
        fleet.replace("\"durationMs\":1200,", "\"durationMs\":12345678,");
        backend.applyFleet(fleet);
        backend.setPage("fleet");

        const auto left = [](QQuickItem *it) { return it->mapToScene(QPointF(0, 0)).x(); };
        const auto shown = [&](const QString &name) {
            QList<QQuickItem *> found;
            for (auto *it : items(window->contentItem(), name))
                if (effectivelyVisible(it))
                    found << it;
            return found;
        };
        const auto problems = [&] {
            QStringList found;
            for (const QString &column : {QString("fleetActivityTime"), QString("fleetActivityDuration"), QString("fleetSessionStarted"),
                                          QString("fleetSessionCalls")}) {
                const auto cells = shown(column);
                if (cells.size() < 2)
                    found << QString("%1: %2 shown").arg(column).arg(cells.size());
                for (auto *cell : cells) {
                    if (left(cell) != left(cells.first()) || cell->width() != cells.first()->width())
                        found << QString("%1 '%2' off its column").arg(column, cell->property("text").toString());
                    if (cell->implicitWidth() > cell->width())
                        found << QString("%1 '%2' elided").arg(column, cell->property("text").toString());
                }
            }
            return found.join('\n');
        };
        const auto texts = [&](const QString &name) {
            QStringList found;
            for (auto *it : shown(name))
                found << it->property("text").toString();
            return found;
        };
        QTRY_VERIFY(shown("fleetProvider").size() == 4 && shown("fleetProvider").first()->width() > 640);
        QVERIFY(texts("fleetSessionCalls").contains("12345 calls"));
        QVERIFY(texts("fleetActivityDuration").contains("12345.7 s"));
        QVERIFY2(problems().isEmpty(), qPrintable(problems()));

        const QStringList englishStamps = texts("fleetActivityTime");
        QVERIFY(write(dir.path() + "/language", "hu\n"));
        QTRY_COMPARE(translator.language(), QString("hu"));
        backend.applyFleet(fleet);
        QTRY_VERIFY(texts("fleetActivityTime") != englishStamps);
        QTRY_VERIFY2(problems().isEmpty(), qPrintable(problems()));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsClearTheVerticalBarWhileScrollingSideways() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        connect(&engine, &QQmlEngine::warnings, this, [&](const QList<QQmlError> &errors) {
            for (const auto &error : errors)
                warnings << error.toString();
        });
        engine.rootContext()->setContextProperty("translator", nullptr);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        QVERIFY(!engine.rootObjects().isEmpty());
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(QTest::qWaitForWindowExposed(window));

        QJsonArray rows;
        for (int i = 0; i < 12; ++i)
            rows.append(QJsonObject{{"id", QString("xai:s%1").arg(i)}, {"provider", "xai"}, {"iconId", "grok"}, {"model", "grok-4.7"},
                                    {"status", "finished"}, {"startMs", 1765976340000.0}, {"durationMs", 1000}, {"errorCount", 0},
                                    {"tokens", QJsonObject{{"processed", 14362}}}, {"cost", QJsonObject{{"kind", "priced"}, {"usd", 0.04}}}});
        backend.applySessions(QJsonDocument(QJsonObject{{"range", "24h"}, {"sessionCount", 12}, {"nowMs", 1765976400000.0},
                                                        {"sessions", rows}}).toJson());
        backend.setPage("sessions");
        auto *scroll = item(window->contentItem(), "sessionScroll");
        QVERIFY(scroll);

        // Narrow enough that the table scrolls sideways, and tall enough that it fits down to the last few pixels.
        window->resize(640, 2400);
        QTRY_VERIFY(scroll->property("bottomScrollBarGutter").toReal() > 0);
        QTRY_COMPARE(scroll->property("scrollBarGutter").toReal(), 0.0);
        const qreal contentHeight = scroll->property("contentHeight").toReal();
        const qreal bottomBar = scroll->property("bottomScrollBarGutter").toReal();
        const int chrome = window->height() - int(scroll->height());
        window->resize(640, chrome + int(std::ceil(contentHeight + bottomBar / 2)));
        QTRY_VERIFY(scroll->height() > contentHeight && scroll->height() < contentHeight + bottomBar);

        QTRY_VERIFY(scroll->property("scrollBarGutter").toReal() > 0);
        QVERIFY(scroll->property("availableHeight").toReal() < contentHeight);
        auto *view = scroll->property("contentItem").value<QQuickItem *>();
        const qreal barLeft = scroll->mapToScene(QPointF(scroll->width() - scroll->property("scrollBarGutter").toReal(), 0)).x();
        QVERIFY(view->mapToScene(QPointF(view->width(), 0)).x() <= barLeft + 0.5);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void fleetAndReplayTextReadsOnEveryOmarchyTheme() {
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray themes = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(themes.size(), 24);
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        QTemporaryDir icons;
        QVERIFY(icons.isValid());
        RestoreEnv assets("FLEET_HEALTH_ICON_ASSETS", icons.path().toUtf8());
        QStringList problems;
        problems += fleetContrastProblems("fallback", {});
        for (const QJsonValue &value : themes) {
            const QJsonObject theme = value.toObject();
            problems += fleetContrastProblems(theme.value("name").toString(), omarchyColorsToml(theme));
        }
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void boardControlsFollowAThemeChangeAndShowFocus() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml",
                      "mode = \"dark\"\n"
                      "accent = \"#e68e0d\"\n"
                      "foreground = \"#bebebe\"\n"
                      "background = \"#121212\"\n"
                      "selection_background = \"#515151\"\n"
                      "red = \"#D35F5F\"\n"
                      "green = \"#FFC107\"\n"
                      "yellow = \"#b91c1c\"\n"
                      "orange = \"#ff9e64\"\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("translator", &translator);
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("backend", &backend);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        engine.load(QUrl("qrc:/Main.qml"));
        auto *window = qobject_cast<QQuickWindow *>(engine.rootObjects().first());
        QVERIFY(window);
        QVERIFY(QTest::qWaitForWindowExposed(window));
        window->requestActivate();
        QVERIFY(QTest::qWaitForWindowActive(window));
        backend.applyStatus(R"({"summary":"1 of 4 providers failing","providers":[{"id":"openai","name":"Codex","state":"failing","pill":"Failing","sentence":"The only call failed."}]})");
        QTRY_VERIFY(item(window->contentItem(), "providerRail"));

        auto *refresh = item(window->contentItem(), "refreshButton");
        auto *idle = item(window->contentItem(), "clearPreference");
        QVERIFY(refresh && idle);
        QCOMPARE(refresh->property("fill").value<QColor>(), QColor("#e68e0d"));
        QCOMPARE(refresh->property("contentItem").value<QQuickItem *>()->property("color").value<QColor>(), QColor("black"));
        QCOMPARE(item(window->contentItem(), "providerRail")->property("color").value<QColor>(), theme.vendorMark("openai"));
        QCOMPARE(item(window->contentItem(), "providerPill")->property("color").value<QColor>(), theme.statusInk("failing"));

        QVERIFY(write(dir.path() + "/theme/colors.toml",
                      "mode = \"light\"\n"
                      "accent = \"#112233\"\n"
                      "foreground = \"#202020\"\n"
                      "background = \"#fafafa\"\n"
                      "selection_background = \"#dddddd\"\n"
                      "red = \"#aa0000\"\n"
                      "green = \"#008800\"\n"
                      "yellow = \"#886600\"\n"
                      "orange = \"#cc5500\"\n"));
        QTRY_COMPARE(theme.accent(), QColor("#112233"));
        QTRY_COMPARE(refresh->property("fill").value<QColor>(), QColor("#112233"));
        QTRY_COMPARE(refresh->property("ink").value<QColor>(), theme.accentForeground());
        QTRY_COMPARE(idle->property("fill").value<QColor>(), QColor("#fafafa"));
        QTRY_COMPARE(idle->property("ink").value<QColor>(), QColor("#202020"));
        QTRY_COMPARE(item(window->contentItem(), "providerRail")->property("color").value<QColor>(), theme.vendorMark("openai"));
        QTRY_COMPARE(item(window->contentItem(), "providerPill")->property("color").value<QColor>(), theme.statusInk("failing"));
        QVERIFY(Theme::contrast(refresh->property("ink").value<QColor>(), refresh->property("fill").value<QColor>()) >= 4.5);
        QVERIFY(Theme::contrast(idle->property("ink").value<QColor>(), idle->property("fill").value<QColor>()) >= 4.5);

        auto *background = refresh->property("background").value<QQuickItem *>();
        QVERIFY(background);
        auto *pen = background->property("border").value<QObject *>();
        QVERIFY(pen);
        QCOMPARE(pen->property("width").toInt(), 0);
        refresh->forceActiveFocus(Qt::TabFocusReason);
        QTRY_COMPARE(pen->property("width").toInt(), 2);
        QCOMPARE(pen->property("color").value<QColor>(), refresh->property("ink").value<QColor>());

        idle->setProperty("enabled", false);
        QTRY_COMPARE(idle->property("ink").value<QColor>(), theme.secondary());
        auto *idlePen = idle->property("background").value<QQuickItem *>()->property("border").value<QObject *>();
        QVERIFY(idlePen);
        QTRY_COMPARE(idlePen->property("width").toInt(), 0);
        QVERIFY(Theme::contrast(theme.secondary(), theme.background()) >= 4.5);
    }
    void usageBarJumpsStraightToASingleSession() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");
        backend.applyUsage(sessionUsage("7d", "xai"));
        QTRY_VERIFY(usageBars(window).size() == 3);
        QTRY_VERIFY(usagePlotSettled(window));
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(usageBars(window).at(0)));

        QCOMPARE(backend.page(), QString("sessions"));
        QCOMPARE(backend.selectedSessionId(), QString("anthropic:solo"));
        QCOMPARE(backend.sessionsRange(), QString("7d"));
        QCOMPARE(backend.sessionsProvider(), QString("xai"));
        QCOMPARE(backend.sessionsStatus(), QString("all"));
        QTRY_VERIFY(!pickerOpen(window));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usageBarOpensAPickerSortedByTheActiveMetric() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");
        backend.applyUsage(sessionUsage());
        QTRY_VERIFY(usageBars(window).size() == 3);
        QTRY_VERIFY(usagePlotSettled(window));

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(usageBars(window).at(1)));
        QVERIFY(pickerOpen(window));
        QTRY_VERIFY(pickerRows(window).size() == 3);
        QStringList byCost = pickerModels(window);
        QVERIFY(byCost.at(0).startsWith("model-pricey"));
        QVERIFY(byCost.at(1).startsWith("model-mid"));
        QVERIFY(byCost.at(2).startsWith("model-cheap"));

        backend.setUsageMetric("tokens");
        QTRY_VERIFY(!pickerOpen(window));
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(usageBars(window).at(1)));
        QTRY_VERIFY(pickerRows(window).size() == 3);
        QStringList byTokens = pickerModels(window);
        QVERIFY(byTokens.at(0).startsWith("model-cheap"));
        QVERIFY(byTokens.at(1).startsWith("model-mid"));
        QVERIFY(byTokens.at(2).startsWith("model-pricey"));

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(pickerRows(window).at(0)));
        QCOMPARE(backend.page(), QString("sessions"));
        QCOMPARE(backend.selectedSessionId(), QString("google:cheap"));
        QCOMPARE(backend.sessionsProvider(), QString("all"));
        QTRY_VERIFY(!pickerOpen(window));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usageSessionPickerDismissesOnEscapeOutsideClickAndChanges() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");
        backend.applyUsage(sessionUsage());
        QTRY_VERIFY(usageBars(window).size() == 3);
        QTRY_VERIFY(usagePlotSettled(window));
        const auto openPicker = [&] {
            QTRY_VERIFY(!pickerOpen(window));
            QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(usageBars(window).at(1)));
            QVERIFY(pickerOpen(window));
            QTRY_VERIFY(usagePicker(window)->property("opened").toBool());
        };

        openPicker();
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!pickerOpen(window));
        QCOMPARE(backend.page(), QString("usage"));

        openPicker();
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, QPoint(4, 4));
        QTRY_VERIFY(!pickerOpen(window));

        openPicker();
        backend.setUsageRange("7d");
        QTRY_VERIFY(!pickerOpen(window));

        openPicker();
        backend.setUsageProvider("xai");
        QTRY_VERIFY(!pickerOpen(window));

        openPicker();
        backend.setUsageMetric("tokens");
        QTRY_VERIFY(!pickerOpen(window));

        openPicker();
        backend.setPage("board");
        QTRY_VERIFY(!pickerOpen(window));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void emptyUsageBarsAreNotClickable() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");
        backend.applyUsage(sessionUsage());
        QTRY_VERIFY(usageBars(window).size() == 3);
        QTRY_VERIFY(usagePlotSettled(window));
        auto *chart = item(window->contentItem(), "usageChart");
        auto *plot = item(window->contentItem(), "usagePlot");
        QVERIFY(chart && plot);

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(usageBars(window).at(2)));
        QTRY_VERIFY(!pickerOpen(window));
        QCOMPARE(backend.page(), QString("usage"));
        QCOMPARE(backend.selectedSessionId(), QString());

        QTest::mouseMove(window, centerOf(usageBars(window).at(2)));
        QTRY_COMPARE(plot->property("hoveredBucket").toInt(), 2);
        QCOMPARE(plot->property("cursorShape").toInt(), static_cast<int>(Qt::ArrowCursor));
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_VERIFY(!pickerOpen(window));
        QCOMPARE(backend.page(), QString("usage"));

        // Moving keyboard focus to a clickable bar must not change the hovered cursor over the empty bar.
        chart->forceActiveFocus();
        QTRY_VERIFY(chart->hasActiveFocus());
        chart->setProperty("focusedBucket", 0);
        QCOMPARE(plot->property("hoveredBucket").toInt(), 2);
        QCOMPARE(plot->property("cursorShape").toInt(), static_cast<int>(Qt::ArrowCursor));

        // Hovering a clickable bar shows the pointing hand, even if keyboard focus moves to an empty bar.
        QTest::mouseMove(window, centerOf(usageBars(window).at(0)));
        QTRY_COMPARE(plot->property("hoveredBucket").toInt(), 0);
        QCOMPARE(plot->property("cursorShape").toInt(), static_cast<int>(Qt::PointingHandCursor));
        chart->setProperty("focusedBucket", 2);
        QCOMPARE(plot->property("hoveredBucket").toInt(), 0);
        QCOMPARE(plot->property("cursorShape").toInt(), static_cast<int>(Qt::PointingHandCursor));

        // Leaving the plot resets hoveredBucket and restores the default cursor.
        QTest::mouseMove(window, QPoint(4, 4));
        QTRY_COMPARE(plot->property("hoveredBucket").toInt(), -1);
        QCOMPARE(plot->property("cursorShape").toInt(), static_cast<int>(Qt::ArrowCursor));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usageBarsRespondToTheKeyboard() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");
        backend.applyUsage(sessionUsage());
        QTRY_VERIFY(usageBars(window).size() == 3);
        auto *chart = item(window->contentItem(), "usageChart");
        QVERIFY(chart);
        chart->forceActiveFocus();
        QTRY_VERIFY(chart->hasActiveFocus());
        QTRY_COMPARE(chart->property("focusedBucket").toInt(), 0);

        QTest::keyClick(window, Qt::Key_Right);
        QCOMPARE(chart->property("focusedBucket").toInt(), 1);
        QTest::keyClick(window, Qt::Key_Space);
        QVERIFY(pickerOpen(window));
        QTest::qWait(300);
        QVERIFY2(!QFile::exists(bin.filePath("calls")), "Space refreshed usage while the chart had focus");
        QTest::keyClick(window, Qt::Key_Down);
        QCOMPARE(usagePicker(window)->property("highlighted").toInt(), 1);
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(backend.selectedSessionId(), QString("anthropic:mid"));
        QCOMPARE(backend.page(), QString("sessions"));
        QTRY_VERIFY(!pickerOpen(window));

        backend.setPage("usage");
        chart->forceActiveFocus();
        QTRY_VERIFY(chart->hasActiveFocus());
        chart->setProperty("focusedBucket", 1);
        QTest::keyClick(window, Qt::Key_Right);
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_VERIFY(!pickerOpen(window));
        QCOMPARE(backend.page(), QString("usage"));

        QTest::keyClick(window, Qt::Key_Left);
        QTest::keyClick(window, Qt::Key_Return);
        QVERIFY(pickerOpen(window));
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!pickerOpen(window));
        QCOMPARE(backend.page(), QString("usage"));

        QTest::keyClick(window, Qt::Key_Left);
        QTest::keyClick(window, Qt::Key_Space);
        QCOMPARE(backend.selectedSessionId(), QString("anthropic:solo"));
        QCOMPARE(backend.page(), QString("sessions"));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usageSessionJumpClearsTheSessionFilters() {
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        backend.setSessionsStatus("failed");
        backend.openSessionFromUsage("openai:s9", "90d", "openai");
        QCOMPARE(backend.page(), QString("sessions"));
        QCOMPARE(backend.selectedSessionId(), QString("openai:s9"));
        QCOMPARE(backend.sessionsRange(), QString("90d"));
        QCOMPARE(backend.sessionsProvider(), QString("openai"));
        QCOMPARE(backend.sessionsStatus(), QString("all"));
    }

    void usageSessionJumpIgnoresAnUnknownRange() {
        Backend backend;
        backend.openSessionFromUsage("anthropic:s1", "1y", "all");
        backend.openSessionFromUsage("", "24h", "all");
        backend.openSessionFromUsage("anthropic:s1", "24h", "");
        QCOMPARE(backend.page(), QString("board"));
        QCOMPARE(backend.selectedSessionId(), QString());
        QCOMPARE(backend.sessionsRange(), QString("24h"));
    }

    void usageSessionPickerTextReadsOnEveryOmarchyTheme() {
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray themes = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(themes.size(), 24);
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        QTemporaryDir icons;
        QVERIFY(icons.isValid());
        RestoreEnv assets("FLEET_HEALTH_ICON_ASSETS", icons.path().toUtf8());
        QStringList problems;
        problems += usagePickerContrastProblems("fallback", {});
        for (const QJsonValue &value : themes) {
            const QJsonObject theme = value.toObject();
            problems += usagePickerContrastProblems(theme.value("name").toString(), omarchyColorsToml(theme));
        }
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }
    void usageSessionJumpClearsStaleSessionsClock() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        Backend backend;
        backend.applySessions(R"({"nowMs":1700000000000,"range":"24h","providerFilter":"all","statusFilter":"all","sessions":[]})");
        backend.openSessionFromUsage("anthropic:solo", "24h", "all");

        const QString logPath = bin.filePath("calls");
        QByteArray logged;
        QTRY_VERIFY([&] {
            QFile file(logPath);
            if (!file.open(QIODevice::ReadOnly))
                return false;
            logged = file.readAll();
            return logged.contains("--id anthropic:solo");
        }());
        QVERIFY2(!logged.contains("--now-ms"), logged.constData());
        QVERIFY2(!logged.contains("1700000000000"), logged.constData());
    }

    void usagePickerAcceptsKeysDuringEnterTransition() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");
        backend.applyUsage(sessionUsage());
        QTRY_VERIFY(usagePlotSettled(window));
        auto *chart = item(window->contentItem(), "usageChart");
        QVERIFY(chart);
        chart->forceActiveFocus();
        QTRY_VERIFY(chart->hasActiveFocus());

        QTest::keyClick(window, Qt::Key_Right);
        QTest::keyClick(window, Qt::Key_Space);
        QVERIFY(pickerOpen(window));
        QVERIFY(!usagePicker(window)->property("opened").toBool());
        QTest::keyClick(window, Qt::Key_Down);
        QCOMPARE(usagePicker(window)->property("highlighted").toInt(), 1);
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(backend.selectedSessionId(), QString("anthropic:mid"));
        QCOMPARE(backend.page(), QString("sessions"));
        QTRY_VERIFY(!pickerOpen(window));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void usagePickerScrollsToKeepHighlightedRowVisible() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("usage");

        QStringList sessions;
        for (int i = 0; i < 9; ++i) {
            sessions << QString(R"({"id":"anthropic:s%1","provider":"anthropic","model":"model-%1","costUsd":%2,"tokens":%3,"calls":1,"startMs":1765992000000,"lastMs":1765992300000})")
                            .arg(i)
                            .arg(9.0 - i, 0, 'f', 2)
                            .arg(100 * (9 - i));
        }
        const QByteArray payload = QString(R"({
            "range":"24h","providerFilter":"all","sessionCount":9,
            "totals":{"uncachedInput":4500,"cachedInput":0,"cacheCreation":0,"output":0,"processed":4500},
            "totalCost":{"kind":"priced","usd":45.0},
            "unpricedTokens":0,"cacheSavingsUsd":0,
            "vendors":[{"provider":"anthropic","iconId":"claude","sessions":9,"tokens":{"processed":4500},"cost":{"kind":"priced","usd":45.0},"costPresentation":{"primaryKind":"api","usd":45.0},"share":1.0,"costShare":1.0}],
            "series":[{"startMs":1765992000000,"byProvider":{"anthropic":{"tokens":4500,"costUsd":45.0}},"sessions":[%1]}],
            "byType":{"input":{"tokens":4500,"costUsd":45.0},"cacheRead":{"tokens":0,"costUsd":0},"cacheWrite":{"tokens":0,"costUsd":0},"output":{"tokens":0,"costUsd":0}},
            "breakdown":[],"limits":[]
        })").arg(sessions.join(',')).toUtf8();
        backend.applyUsage(payload);
        QTRY_VERIFY(usageBars(window).size() == 1);
        auto *chart = item(window->contentItem(), "usageChart");
        QVERIFY(chart);
        chart->forceActiveFocus();
        QTRY_VERIFY(chart->hasActiveFocus());

        QTest::keyClick(window, Qt::Key_Return);
        QVERIFY(pickerOpen(window));
        auto *list = item(usagePicker(window)->property("contentItem").value<QQuickItem *>(), "usageSessionPickerList");
        QVERIFY(list);

        for (int i = 0; i < 7; ++i)
            QTest::keyClick(window, Qt::Key_Down);
        QCOMPARE(usagePicker(window)->property("highlighted").toInt(), 7);
        const double contentY = list->property("contentY").toDouble();
        const double viewHeight = list->height();
        QVERIFY2(contentY > 0.0, "ListView did not scroll down for index 7");
        QVERIFY(7 * 44.0 >= contentY - 0.5);
        QVERIFY(8 * 44.0 <= contentY + viewHeight + 0.5);

        for (int i = 0; i < 7; ++i)
            QTest::keyClick(window, Qt::Key_Up);
        QCOMPARE(usagePicker(window)->property("highlighted").toInt(), 0);
        QVERIFY(list->property("contentY").toDouble() <= 0.5);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }
    void sessionsFilterSelectionsStaySortedAndValid() {
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend backend;
        backend.toggleSessionsProvider("openai");
        backend.toggleSessionsProvider("anthropic");
        QCOMPARE(backend.sessionsProviders(), (QStringList{"anthropic", "openai"}));
        QCOMPARE(backend.sessionsProvider(), QString("anthropic,openai"));
        backend.toggleSessionsProvider("openai");
        QCOMPARE(backend.sessionsProviders(), QStringList{"anthropic"});
        backend.toggleSessionsProvider("all");
        QVERIFY(backend.sessionsProviders().isEmpty());
        QCOMPARE(backend.sessionsProvider(), QString("all"));

        backend.toggleSessionsStatus("failed");
        backend.toggleSessionsStatus("running");
        QCOMPARE(backend.sessionsStatuses(), (QStringList{"running", "failed"}));
        QCOMPARE(backend.sessionsStatus(), QString("running,failed"));
        backend.toggleSessionsStatus("paused");
        QCOMPARE(backend.sessionsStatuses(), (QStringList{"running", "failed"}));
        backend.setSessionsStatuses({"stuck", "paused"});
        QCOMPARE(backend.sessionsStatuses(), (QStringList{"running", "failed"}));
        backend.setSessionsStatus("stuck");
        QCOMPARE(backend.sessionsStatuses(), QStringList{"stuck"});
        backend.setSessionsStatus("all");
        QCOMPARE(backend.sessionsStatus(), QString("all"));

        backend.setSessionsProvider("xai,anthropic,xai");
        QCOMPARE(backend.sessionsProviders(), (QStringList{"anthropic", "xai"}));
        backend.setSessionsProvider("");
        QVERIFY(backend.sessionsProviders().isEmpty());
    }

    void sessionsFilterMenusStayOpenWhileTogglingRows() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("sessions");
        auto *status = item(window->contentItem(), "sessionsStatusFilter");
        QVERIFY(status);

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(status));
        QTRY_VERIFY(filterOpen(window, "sessionsStatusFilter"));
        const auto rows = filterRows(window, "sessionsStatusFilter");
        QCOMPARE(rows.size(), 5);
        QCOMPARE(filterRowLabel(rows.at(0)), QString("All statuses"));
        QCOMPARE(filterRowLabel(rows.at(1)), QString("Running"));
        QCOMPARE(filterRowLabel(rows.at(2)), QString("Stuck"));

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(rows.at(1)));
        QCOMPARE(backend.sessionsStatuses(), QStringList{"running"});
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(rows.at(2)));
        QCOMPARE(backend.sessionsStatuses(), (QStringList{"running", "stuck"}));
        QVERIFY2(filterOpen(window, "sessionsStatusFilter"), "a row click closed the menu");
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("Running, Stuck"));
        QTRY_VERIFY(!logLines(bin.filePath("calls")).isEmpty()
                    && logLines(bin.filePath("calls")).last().endsWith("--status running,stuck"));

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(rows.at(0)));
        QVERIFY(backend.sessionsStatuses().isEmpty());
        QVERIFY(filterOpen(window, "sessionsStatusFilter"));
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("All statuses"));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterButtonSecondClickClosesTheMenu() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("sessions");
        auto *status = item(window->contentItem(), "sessionsStatusFilter");
        QVERIFY(status);

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(status));
        QTRY_VERIFY(filterOpen(window, "sessionsStatusFilter"));

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(status));
        QTRY_VERIFY(!filterOpen(window, "sessionsStatusFilter"));
        QTest::qWait(50);
        QVERIFY2(!filterOpen(window, "sessionsStatusFilter"), "second click on open filter button reopened the menu");

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(status));
        QTRY_VERIFY(filterOpen(window, "sessionsStatusFilter"));
        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, QPoint(4, 4));
        QTRY_VERIFY(!filterOpen(window, "sessionsStatusFilter"));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterMenusReadTheKeyboard() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("sessions");
        auto *provider = item(window->contentItem(), "sessionsVendorFilter");
        QVERIFY(provider);
        provider->forceActiveFocus();
        QTRY_VERIFY(provider->hasActiveFocus());

        // Space opens the menu; it must not reach the window's Space refresh.
        QTest::keyClick(window, Qt::Key_Space);
        QVERIFY(filterOpen(window, "sessionsVendorFilter"));
        QVERIFY2(!QFile::exists(bin.filePath("calls")), "Space refreshed the sessions instead of opening the menu");

        // Down moves the highlight; Space and Enter toggle the highlighted row and keep the menu open.
        QTest::keyClick(window, Qt::Key_Down);
        QTest::keyClick(window, Qt::Key_Space);
        QCOMPARE(backend.sessionsProviders(), QStringList{"anthropic"});
        QTest::keyClick(window, Qt::Key_Down);
        QTest::keyClick(window, Qt::Key_Down);
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(backend.sessionsProviders(), (QStringList{"anthropic", "openai"}));
        QVERIFY(filterOpen(window, "sessionsVendorFilter"));

        // Escape closes the menu and leaves the focus on the button.
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!filterOpen(window, "sessionsVendorFilter"));
        QVERIFY(provider->hasActiveFocus());

        // Moving focus away closes the menu.
        QTest::keyClick(window, Qt::Key_Return);
        QVERIFY(filterOpen(window, "sessionsVendorFilter"));
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(!filterOpen(window, "sessionsVendorFilter"));

        // Leaving the Sessions tab closes an open menu.
        provider->forceActiveFocus();
        QTRY_VERIFY(provider->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Space);
        QVERIFY(filterOpen(window, "sessionsVendorFilter"));
        backend.setPage("board");
        QTRY_VERIFY(!filterOpen(window, "sessionsVendorFilter"));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterMenuScrollsItsRowsWithTheArrowKeys() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("sessions");
        auto *status = item(window->contentItem(), "sessionsStatusFilter");
        QVERIFY(status);
        status->setProperty("visibleRows", 2);

        QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(status));
        QTRY_VERIFY(filterOpen(window, "sessionsStatusFilter"));
        QObject *menu = window->findChild<QObject *>("sessionsStatusFilterMenu");
        auto *list = item(window->contentItem(), "sessionsStatusFilterList");
        QVERIFY(menu && list);
        for (int i = 0; i < 4; ++i)
            QTest::keyClick(window, Qt::Key_Down);
        QCOMPARE(menu->property("highlighted").toInt(), 4);
        QTRY_VERIFY(list->property("contentY").toDouble() > 0);

        // The fifth row, which starts the list's fourth step, sits inside the two-row viewport.
        const QQuickItem *row = filterRows(window, "sessionsStatusFilter").at(4);
        const double top = row->y();
        const double viewTop = list->property("contentY").toDouble();
        const double viewHeight = list->property("height").toDouble();
        QVERIFY2(top >= viewTop && top + row->height() <= viewTop + viewHeight, "the highlighted row scrolled out of view");
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterLabelsSummarizeTheSelection() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("sessions");

        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("All statuses"));
        backend.toggleSessionsStatus("stuck");
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("Stuck"));
        backend.toggleSessionsStatus("running");
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("Running, Stuck"));
        backend.toggleSessionsStatus("finished");
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("3 selected"));
        backend.toggleSessionsStatus("all");
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("All statuses"));

        backend.toggleSessionsProvider("google");
        QCOMPARE(filterLabel(window, "sessionsVendorFilter"), QString("Gemini"));
        backend.toggleSessionsProvider("xai");
        QCOMPARE(filterLabel(window, "sessionsVendorFilter"), QString("Grok, Gemini"));
        backend.toggleSessionsProvider("anthropic");
        QCOMPARE(filterLabel(window, "sessionsVendorFilter"), QString("Claude, Grok, Gemini"));
        backend.toggleSessionsProvider("openai");
        QCOMPARE(filterLabel(window, "sessionsVendorFilter"), QString("4 selected"));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterLabelCountsWhenTheNamesDoNotFit() {
        QTemporaryDir dir;
        Theme theme(dir.path());
        QQmlApplicationEngine engine;
        engine.rootContext()->setContextProperty("theme", &theme);
        engine.rootContext()->setContextProperty("preferences", defaultPreferences());
        QQmlComponent component(&engine, QUrl("qrc:/FilterMenu.qml"));
        QVERIFY2(component.isReady(), qPrintable(component.errorString()));

        const QVariantList choices{
            QVariantMap{{"id", "all"}, {"label", "All statuses"}},
            QVariantMap{{"id", "running"}, {"label", "Running"}},
            QVariantMap{{"id", "stuck"}, {"label", "Stuck"}},
            QVariantMap{{"id", "finished"}, {"label", "Finished"}},
        };
        const auto summary = [&](int width, const QStringList &selected) {
            QObject *filter = component.createWithInitialProperties(
                QVariantMap{{"choices", choices}, {"selected", selected}, {"width", width}});
            if (!filter)
                return QStringLiteral("not created");
            const QString text = filter->property("text").toString();
            delete filter;
            return text;
        };
        QCOMPARE(summary(400, {}), QString("All statuses"));
        QCOMPARE(summary(400, {"stuck"}), QString("Stuck"));
        QCOMPARE(summary(400, {"running", "stuck"}), QString("Running, Stuck"));
        QCOMPARE(summary(400, {"running", "stuck", "finished"}), QString("Running, Stuck, Finished"));
        // The same two names no longer fit a narrow button, so the count replaces them.
        QCOMPARE(summary(60, {"running", "stuck"}), QString("2 selected"));
    }

    void sessionsFilterCursorFollowsThePointerNotFocus() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setPage("sessions");
        auto *status = item(window->contentItem(), "sessionsStatusFilter");
        QVERIFY(status);

        QTest::mouseMove(window, QPoint(4, 4));
        QTRY_COMPARE(status->property("pointerCursor").toInt(), static_cast<int>(Qt::ArrowCursor));
        status->forceActiveFocus();
        QTRY_VERIFY(status->hasActiveFocus());
        QCOMPARE(status->property("pointerCursor").toInt(), static_cast<int>(Qt::ArrowCursor));
        QTest::mouseMove(window, centerOf(status));
        QTRY_COMPARE(status->property("pointerCursor").toInt(), static_cast<int>(Qt::PointingHandCursor));
        QTest::mouseMove(window, QPoint(4, 4));
        QTRY_COMPARE(status->property("pointerCursor").toInt(), static_cast<int>(Qt::ArrowCursor));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterMatchesAUsageJump() {
        QTemporaryDir bin;
        const QString script = stallingHealth(bin.path());
        RestoreEnv env("FLEET_HEALTH_BIN", script.toUtf8());
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.setSessionsProviders({"xai"});
        backend.setSessionsStatuses({"stuck"});
        backend.setPage("sessions");
        // Opens a filter menu from the list, where the filter bar is on screen.
        const auto openMenu = [&](const QString &name) {
            auto *button = item(window->contentItem(), name);
            QVERIFY(button);
            QTRY_VERIFY(button->isVisible());
            QTest::mouseClick(window, Qt::LeftButton, Qt::NoModifier, centerOf(button));
            QTRY_VERIFY(filterOpen(window, name));
        };

        backend.openSessionFromUsage("openai:s9", "90d", "openai");
        QCOMPARE(backend.page(), QString("sessions"));
        QCOMPARE(backend.sessionsProviders(), QStringList{"openai"});
        QVERIFY(backend.sessionsStatuses().isEmpty());
        QCOMPARE(filterLabel(window, "sessionsVendorFilter"), QString("Codex"));
        QCOMPARE(filterLabel(window, "sessionsStatusFilter"), QString("All statuses"));

        // Back on the list, the menus show what the jump selected.
        backend.closeSession();
        openMenu("sessionsVendorFilter");
        const auto providerRows = filterRows(window, "sessionsVendorFilter");
        QCOMPARE(providerRows.size(), 5);
        QVERIFY(providerRows.at(3)->property("checked").toBool());
        QVERIFY(!providerRows.at(0)->property("checked").toBool());
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!filterOpen(window, "sessionsVendorFilter"));
        openMenu("sessionsStatusFilter");
        const auto statusRows = filterRows(window, "sessionsStatusFilter");
        QCOMPARE(statusRows.size(), 5);
        QVERIFY(statusRows.at(0)->property("checked").toBool());
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!filterOpen(window, "sessionsStatusFilter"));

        backend.openSessionFromUsage("anthropic:solo", "24h", "all");
        QVERIFY(backend.sessionsProviders().isEmpty());
        QCOMPARE(filterLabel(window, "sessionsVendorFilter"), QString("All providers"));
        backend.closeSession();
        openMenu("sessionsVendorFilter");
        const auto allRows = filterRows(window, "sessionsVendorFilter");
        QVERIFY(!allRows.isEmpty());
        QVERIFY(allRows.first()->property("checked").toBool());
        QTest::keyClick(window, Qt::Key_Escape);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsFilterMenusReadOnEveryOmarchyTheme() {
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray themes = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(themes.size(), 24);
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        QTemporaryDir icons;
        QVERIFY(icons.isValid());
        RestoreEnv assets("FLEET_HEALTH_ICON_ASSETS", icons.path().toUtf8());
        QStringList problems;
        problems += filterMenuContrastProblems("fallback", {});
        for (const QJsonValue &value : themes) {
            const QJsonObject theme = value.toObject();
            problems += filterMenuContrastProblems(theme.value("name").toString(), omarchyColorsToml(theme));
        }
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void taskRepliesKeepOnlyKnownTargetsAndLocalLinks() {
        Backend backend;
        backend.applyTaskProjects(R"({"projects":[{"id":"p1","title":"Repo","path":"/repo"},{"id":"","title":"x"},{"id":"p3"},7],
            "problem":null,"providers":{"anthropic":{"instance":"codex","model":"m"},"openai":{"instance":"codex","model":"gpt-6.3-astra"},
            "xai":{"instance":"cursor"},"mistral":{"instance":"mistral","model":"m"}}})");
        QCOMPARE(backend.taskPhase(), QString("ready"));
        QCOMPARE(backend.taskProjects().size(), 1);
        QCOMPARE(backend.taskTargets().keys(), QStringList{"openai"});
        QCOMPARE(backend.taskProblem(), QString());
        backend.applyTaskProjects(R"({"projects":[],"problem":null})");
        QCOMPARE(backend.taskProblem(), QString("noProjects"));
        backend.applyTaskProjects("{");
        QCOMPARE(backend.taskProblem(), QString("failed"));

        const auto urlOf = [&](const QString &url) {
            backend.applyTaskThread(QJsonDocument(QJsonObject{{"threadId", "t1"}, {"url", url}}).toJson());
            return backend.taskThread().value("url").toString();
        };
        for (const QString &good : {QString("http://127.0.0.1:3773/e/t1"), QString("https://localhost:3773/e/t1"), QString("http://[::1]:3773/e/t1"),
                                    QString("http://127.0.0.1:3773/e/mcp%3At1")})
            QCOMPARE(urlOf(good), good);
        for (const QString &bad : {QString("file:///etc/passwd"), QString("javascript:alert(1)"), QString("http://example.com/e/t1"),
                                   QString("http://127.0.0.1.example.com/"), QString("http://me@127.0.0.1/"), QString("t3code://x"), QString()})
            QCOMPARE(urlOf(bad), QString());
        QCOMPARE(backend.taskPhase(), QString("started"));

        for (const QByteArray &junk : {QByteArray("{"), QByteArray("{}"), QByteArray(R"({"threadId":7})")}) {
            backend.applyTaskThread(junk);
            QCOMPARE(backend.taskPhase(), QString("failed"));
            QVERIFY(!backend.taskDetail().isEmpty());
        }
        for (const QString &id : {QString("anthropic"), QString("openai"), QString("google"), QString("xai")})
            QVERIFY(backend.canStartTask(id));
        for (const QString &id : {QString(), QString("claudeAgent"), QString("grokbot"), QString("mistral")})
            QVERIFY(!backend.canStartTask(id));
    }

    void startTaskSendsThePromptOnStdinAndRefusesBadInput() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", taskHealth(dir.path(), "sleep 0.2; echo '{\"threadId\":\"t-1\",\"url\":null}'").toUtf8());
        Backend backend;
        backend.startTask("xai", "p1", "too early");
        QCOMPARE(backend.taskPhase(), QString("idle"));
        backend.loadTaskProjects();
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        backend.startTask("mistral", "p1", "hi");
        backend.startTask("xai", "p9", "hi");
        backend.startTask("xai", "", "hi");
        backend.startTask("xai", "p1", " \n\t");
        QCOMPARE(backend.taskPhase(), QString("ready"));

        const QString prompt = "--wait $(whoami) `id` \"a\" 'b'\nline two; rm -rf x\næøå 🥔";
        backend.startTask("xai", "p2", prompt);
        QCOMPARE(backend.taskPhase(), QString("dispatching"));
        backend.startTask("openai", "p1", "a second click");
        backend.loadTaskProjects();
        QTRY_COMPARE(backend.taskPhase(), QString("started"));
        QCOMPARE(QString::fromUtf8(fileText(dir.filePath("prompt"))), prompt);
        QCOMPARE(logLines(dir.filePath("log")), QStringList({"t3-projects --json", "t3-launch --provider xai --project=p2 --json"}));
    }

    void taskFailuresKeepTheirReason() {
        {
            RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
            Backend backend;
            backend.loadTaskProjects();
            QTRY_COMPARE(backend.taskProblem(), QString("failed"));
            QVERIFY(!backend.taskDetail().isEmpty());
        }
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", taskHealth(dir.path(), "echo 'No running T3 Code server.' >&2; exit 1").toUtf8());
        Backend backend;
        backend.loadTaskProjects();
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        backend.startTask("openai", "p1", "hi");
        QTRY_COMPARE(backend.taskPhase(), QString("failed"));
        QCOMPARE(backend.taskDetail(), QString("No running T3 Code server."));
        QCOMPARE(backend.taskProjects().size(), 2);
    }

    void newTaskComposerWorksFromTheKeyboard() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN",
                       taskHealth(dir.path(), "sleep 0.3; echo '{\"threadId\":\"t-42\",\"url\":\"http://127.0.0.1:3773/e/t-42\"}'").toUtf8());
        QVERIFY(write(dir.path() + "/language", "en\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        UrlCatcher browser;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.applyStatus(routingStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "newTask").size(), 4);

        auto *cardButton = newTaskButton(window, "xai");
        cardButton->forceActiveFocus(Qt::TabFocusReason);
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_VERIFY(composerOpen(window));
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        QTRY_COMPARE(composerText(window, "taskTitle"), QString("New T3 task on Grok"));
        QCOMPARE(composerText(window, "taskTarget"), QString("cursor  ·  default"));
        QCOMPARE(composerText(window, "taskProjectPath"), QString("/work/tracefleet"));
        QVERIFY(composerText(window, "taskSafety").contains("never messages or interrupts"));

        auto *prompt = composerItem(window, "taskPrompt");
        auto *submit = composerItem(window, "startTask");
        QTRY_VERIFY(prompt->hasActiveFocus());
        QVERIFY(!submit->isEnabled());
        QTest::keyClick(window, Qt::Key_Return, Qt::ControlModifier);
        QCOMPARE(backend.taskPhase(), QString("ready"));
        for (const char key : {'q', ' ', 's'})
            QTest::keyClick(window, key);
        QTest::keyClick(window, Qt::Key_Return);
        QTest::keyClick(window, 'b');
        QCOMPARE(prompt->property("text").toString(), QString("q s\nb"));
        QCOMPARE(backend.page(), QString("board"));
        QVERIFY(submit->isEnabled());

        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(submit->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(composerItem(window, "closeTask")->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Backtab, Qt::ShiftModifier);
        QTest::keyClick(window, Qt::Key_Backtab, Qt::ShiftModifier);
        QTRY_VERIFY(prompt->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Backtab, Qt::ShiftModifier);
        auto *picker = composerItem(window, "taskProject");
        QTRY_VERIFY(picker->hasActiveFocus());
        QObject *menu = picker->property("popup").value<QObject *>();
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_VERIFY(menu->property("visible").toBool());
        QTest::keyClick(window, Qt::Key_Down);
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_COMPARE(composerText(window, "taskProjectPath"), QString("/work/recipes"));
        QTRY_VERIFY(!menu->property("visible").toBool());

        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!composerOpen(window));
        QTRY_VERIFY(cardButton->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_VERIFY(composerOpen(window));
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        QCOMPARE(prompt->property("text").toString(), QString("q s\nb"));

        QTRY_VERIFY(prompt->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Return, Qt::ControlModifier);
        QCOMPARE(backend.taskPhase(), QString("dispatching"));
        QVERIFY(!submit->isEnabled());
        QTest::keyClick(window, Qt::Key_Return, Qt::ControlModifier);
        QTRY_VERIFY(!newTaskButton(window, "openai")->isEnabled());
        QTRY_COMPARE(backend.taskPhase(), QString("started"));
        QCOMPARE(fileText(dir.filePath("prompt")), QByteArray("q s\nb"));
        QCOMPARE(composerText(window, "taskThreadId"), QString("Thread ID: t-42"));
        QCOMPARE(prompt->property("text").toString(), QString());

        QTRY_VERIFY(composerItem(window, "openTaskThread")->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(browser.opened, QList<QUrl>{QUrl("http://127.0.0.1:3773/e/t-42")});
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(composerItem(window, "copyTaskThread")->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Space);
        QCOMPARE(QGuiApplication::clipboard()->text(), QString("t-42"));
        QCOMPARE(composerText(window, "copyTaskThread"), QString("Copied"));
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!composerOpen(window));

        QCOMPARE(logLines(dir.filePath("log")),
                 QStringList({"t3-projects --json", "t3-projects --json", "t3-launch --provider xai --project=p2 --json"}));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void newTaskComposerShowsAResultThatArrivedWhileClosed() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", taskHealth(dir.path(), "sleep 0.3; echo 'T3 refused.' >&2; exit 1").toUtf8());
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.applyStatus(routingStatusPayload());
        QTRY_VERIFY(newTaskButton(window, "openai"));
        const auto open = [&](const QString &provider) {
            return QMetaObject::invokeMethod(newTaskButton(window, provider), "clicked");
        };
        QVERIFY(open("openai"));
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        composerItem(window, "taskPrompt")->setProperty("text", "Add a test");
        QTest::keyClick(window, Qt::Key_Return, Qt::ControlModifier);
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!composerOpen(window));
        QTRY_COMPARE(backend.taskPhase(), QString("failed"));
        QVERIFY(open("openai"));
        QTRY_COMPARE(composerText(window, "taskDetail"), QString("T3 refused."));
        QCOMPARE(composerItem(window, "taskPrompt")->property("text").toString(), QString("Add a test"));
        QVERIFY(composerItem(window, "startTask")->isEnabled());

        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!composerOpen(window));
        QVERIFY(open("google"));
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        QCOMPARE(composerText(window, "taskTarget"), QString("antigravity  ·  gemini-4-carbon"));
        QCOMPARE(composerText(window, "taskError"), QString());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void newTaskComposerFitsTheSmallestWindow() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", taskHealth(dir.path(), "printf 'No running T3 Code server. %.0s' {1..22} >&2; exit 1").toUtf8());
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        window->resize(640, 460);
        backend.applyStatus(routingStatusPayload());
        QTRY_VERIFY(newTaskButton(window, "xai"));
        QVERIFY(QMetaObject::invokeMethod(newTaskButton(window, "xai"), "clicked"));
        QTRY_COMPARE(backend.taskPhase(), QString("ready"));
        backend.applyTaskProjects(taskProjectsPayload("\"stopped\""));
        backend.startTask("xai", "p1", "hi");
        QTRY_COMPARE(backend.taskPhase(), QString("failed"));
        QTest::qWait(100);
        auto *content = composerContent(window);
        for (const QString &name : {QString("taskTitle"), QString("taskPrompt"), QString("taskError"), QString("startTask"), QString("closeTask")}) {
            auto *found = composerItem(window, name);
            const QRectF box = found->mapRectToItem(content, QRectF(0, 0, found->width(), found->height()));
            QVERIFY2(box.top() >= -0.5 && box.bottom() <= content->height() + 0.5, qPrintable(QString("%1 leaves the composer: %2 to %3 of %4").arg(name).arg(box.top()).arg(box.bottom()).arg(content->height())));
        }
        QVERIFY(composerItem(window, "taskPrompt")->height() >= 40);
    }

    void newTaskComposerTextReadsOnEveryOmarchyTheme() {
        QStringList problems = composerContrastProblems("fallback", {});
        problems += composerContrastProblems("matte-black", "mode = \"dark\"\naccent = \"#e68e0d\"\nforeground = \"#bebebe\"\n"
                                                            "background = \"#121212\"\nselection_background = \"#515151\"\n"
                                                            "color1 = \"#D35F5F\"\ncolor2 = \"#FFC107\"\ncolor3 = \"#b91c1c\"\n"
                                                            "color7 = \"#bebebe\"\ncolor8 = \"#8a8a8d\"\n");
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray official = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(official.size(), 24);
        for (const QJsonValue &value : official)
            problems += composerContrastProblems("official " + value.toObject().value("name").toString(), omarchyColorsToml(value.toObject()));
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void handoffAndReviewSendOnlyOfferedChoicesWithTheirTextOnStdin() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", handoffHealth(dir.path(), "sleep 0.2; cat handed.json", "sleep 0.2; cat reviewed.json").toUtf8());
        Backend backend;
        backend.startHandoff("t-1", "xai", "too early");
        backend.startReview("xai", "diff-review", "/w/busy", "too early");
        QCOMPARE(backend.handoff()->phase(), QString("idle"));
        QCOMPARE(backend.review()->phase(), QString("idle"));
        backend.handoff()->load();
        backend.review()->load();
        QVERIFY(flowsReady({backend.handoff(), backend.review()}));

        for (const QString &thread : {QString("t-run"), QString("t-9"), QString()})
            backend.startHandoff(thread, "xai", "hi");
        for (const QString &provider : {QString("mistral"), QString("cursor"), QString()})
            backend.startHandoff("t-1", provider, "hi");
        backend.startReview("google", "diff-review", "/w/busy", "gemini is not installed");
        backend.startReview("mistral", "diff-review", "/w/busy", "hi");
        backend.startReview("xai", "fix-it", "/w/busy", "hi");
        backend.startReview("xai", "diff-review", "/etc", "hi");
        QCOMPARE(backend.handoff()->phase(), QString("ready"));
        QCOMPARE(backend.review()->phase(), QString("ready"));

        const QString text = "--x $(whoami) `id` \"a\" 'b'\nline two; rm -rf x\næøå 🥔";
        backend.startHandoff("t-1", "xai", text);
        backend.startReview("openai", "security-review", "/w/busy", text);
        QCOMPARE(backend.handoff()->phase(), QString("running"));
        QCOMPARE(backend.review()->phase(), QString("running"));
        backend.startHandoff("t-2", "openai", "a second click");
        backend.handoff()->load();
        QTRY_COMPARE(backend.handoff()->phase(), QString("done"));
        QTRY_COMPARE(backend.review()->phase(), QString("done"));
        QCOMPARE(QString::fromUtf8(fileText(dir.filePath("next"))), text);
        QCOMPARE(QString::fromUtf8(fileText(dir.filePath("question"))), text);
        QStringList log = logLines(dir.filePath("log"));
        log.sort();
        QCOMPARE(log, QStringList({"delegate --provider openai --kind security-review --path=/w/busy --prompt=- --json",
                                   "t3-handoff --thread=t-1 --provider xai --next=- --json"}));
        QCOMPARE(backend.handoff()->result().value("commitSha").toString(), QString("0123456789abcdef0123"));
        QCOMPARE(backend.review()->result().value("outputPath").toString(), QString("/state/delegations/review.md"));
    }

    void handoffRepliesKeepOnlyLocalLinksAndReportJunk() {
        Backend backend;
        backend.handoff()->applyResult(HANDED_OFF_ELSEWHERE);
        QCOMPARE(backend.handoff()->phase(), QString("done"));
        QCOMPARE(backend.handoff()->result().value("link").toString(), QString());
        backend.handoff()->applyResult(HANDED_OFF);
        QCOMPARE(backend.handoff()->result().value("link").toString(), QString("http://127.0.0.1:3773/e/t-9"));
        for (const QByteArray &junk : {QByteArray("{"), QByteArray("{}"), QByteArray(R"({"threadId":7})")}) {
            backend.handoff()->applyResult(junk);
            QCOMPARE(backend.handoff()->phase(), QString("failed"));
            QVERIFY(!backend.handoff()->detail().isEmpty());
        }
        backend.review()->applyResult(HANDED_OFF);
        QCOMPARE(backend.review()->phase(), QString("failed"));
        backend.handoff()->applyChoices("[");
        QCOMPARE(backend.handoff()->problem(), QString("threadsFailed"));

        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Backend missing;
        missing.handoff()->load();
        QTRY_COMPARE(missing.handoff()->problem(), QString("threadsFailed"));
        QVERIFY(!missing.handoff()->detail().isEmpty());
    }

    void closingTheWindowLetsAHandoffFinishAndStopsAReview() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN",
                       handoffHealth(dir.path(), "sleep 0.5; touch handoff-finished", "sleep 0.5; touch review-finished").toUtf8());
        {
            Backend backend;
            backend.handoff()->applyChoices(handoffThreadsPayload());
            backend.review()->applyChoices(reviewTargetsPayload());
            backend.startHandoff("t-1", "xai", "keep going");
            backend.startReview("xai", "diff-review", "/w/busy", "");
            QTRY_COMPARE(logLines(dir.filePath("log")).size(), 2);
        }
        QTRY_VERIFY(QFileInfo::exists(dir.filePath("handoff-finished")));
        QCOMPARE(fileText(dir.filePath("next")), QByteArray("keep going"));
        QTest::qWait(300);
        QVERIFY(!QFileInfo::exists(dir.filePath("review-finished")));
    }

    void closingTheWindowStopsTheReviewsOwnChildren() {
        for (const QByteArray trap : {"", "trap '' TERM; "}) {
            QTemporaryDir dir;
            RestoreEnv bin("FLEET_HEALTH_BIN",
                           handoffHealth(dir.path(), "exit 1", trap + "sleep 30 & echo $! > child.tmp; mv child.tmp child; wait").toUtf8());
            pid_t child = 0;
            {
                Backend backend;
                backend.review()->applyChoices(reviewTargetsPayload());
                backend.startReview("xai", "diff-review", "/w/busy", "");
                QTRY_VERIFY(QFileInfo::exists(dir.filePath("child")));
                child = fileText(dir.filePath("child")).trimmed().toInt();
                QVERIFY(child > 0 && ::kill(child, 0) == 0);
            }
            QTRY_VERIFY2(::kill(child, 0) != 0, "the review's child outlived the window");
        }
    }

    void aFailedReviewLoadDoesNotBlameT3Threads() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", handoffHealth(dir.path(), "exit 1", "exit 1").toUtf8());
        QVERIFY(QFile::remove(dir.filePath("targets.json")));
        QVERIFY(write(dir.path() + "/language", "en\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.applyStatus(routingStatusPayload());
        QTRY_VERIFY(passWorkButton(window, "xai"));
        QVERIFY(QMetaObject::invokeMethod(passWorkButton(window, "xai"), "clicked"));
        QVERIFY(flowsReady({backend.handoff(), backend.review()}));
        QCOMPARE(handoffText(window, "handoffProblem"), QString());
        handoffDialog(window)->setProperty("tab", "review");
        QTRY_COMPARE(handoffText(window, "handoffProblem"), QString("Could not read what can be reviewed."));
        QVERIFY(handoffText(window, "handoffDetail").contains("targets.json"));
        QVERIFY(!handoffItem(window, "startHandoff")->isEnabled());

        backend.handoff()->applyChoices("[");
        handoffDialog(window)->setProperty("tab", "handoff");
        QTRY_COMPARE(handoffText(window, "handoffProblem"), QString("Could not read T3 threads."));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void handoffDialogWorksFromTheKeyboard() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", handoffHealth(dir.path(), "sleep 0.3; cat handed.json", "sleep 0.3; cat reviewed.json").toUtf8());
        QVERIFY(write(dir.path() + "/language", "en\n"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        UrlCatcher browser;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.applyStatus(routingStatusPayload());
        QTRY_COMPARE(items(window->contentItem(), "passWork").size(), 4);

        auto *cardButton = passWorkButton(window, "xai");
        cardButton->forceActiveFocus(Qt::TabFocusReason);
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_VERIFY(handoffOpen(window));
        QVERIFY(flowsReady({backend.handoff(), backend.review()}));
        QCOMPARE(handoffText(window, "handoffTitle"), QString("Hand off work to Grok"));
        QCOMPARE(handoffText(window, "handoffTarget"), QString("cursor  ·  default"));
        QTRY_COMPARE(handoffText(window, "handoffThreadLine"), QString("feat/parser  ·  tracefleet"));
        auto *next = handoffItem(window, "handoffNext");
        auto *submit = handoffItem(window, "startHandoff");
        QTRY_VERIFY(next->hasActiveFocus());
        QVERIFY(submit->isEnabled());

        QTest::keyClick(window, Qt::Key_Backtab, Qt::ShiftModifier);
        auto *picker = handoffItem(window, "handoffThread");
        QTRY_VERIFY(picker->hasActiveFocus());
        QObject *menu = picker->property("popup").value<QObject *>();
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_VERIFY(menu->property("visible").toBool());
        QTest::keyClick(window, Qt::Key_Up);
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_COMPARE(handoffText(window, "handoffThreadLine"), QString("Still running. Let it finish, or stop it in T3 Code."));
        QVERIFY(!submit->isEnabled());
        QTRY_VERIFY(!menu->property("visible").toBool());
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_VERIFY(menu->property("visible").toBool());
        QTest::keyClick(window, Qt::Key_Down);
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_VERIFY(submit->isEnabled());

        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(next->hasActiveFocus());
        for (const char key : {'q', ' ', 's'})
            QTest::keyClick(window, key);
        QCOMPARE(next->property("text").toString(), QString("q s"));
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!handoffOpen(window));
        QTRY_VERIFY(cardButton->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_VERIFY(handoffOpen(window));
        QVERIFY(flowsReady({backend.handoff(), backend.review()}));
        QCOMPARE(next->property("text").toString(), QString("q s"));

        QTRY_VERIFY(next->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(submit->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(backend.handoff()->phase(), QString("running"));
        QVERIFY(!submit->isEnabled());
        QTRY_VERIFY(!passWorkButton(window, "openai")->isEnabled());
        QTRY_COMPARE(backend.handoff()->phase(), QString("done"));
        QCOMPARE(fileText(dir.filePath("next")), QByteArray("q s"));
        QCOMPARE(handoffText(window, "handoffDone"), QString("Handed off to Grok."));
        QCOMPARE(handoffText(window, "handoffThreadId"), QString("Thread ID: t-9"));
        QCOMPARE(handoffText(window, "handoffCommit"), QString("Saved as commit 0123456789ab on feat/parser."));
        QCOMPARE(handoffText(window, "handoffNotePath"), QString("Note: /state/handoffs/note.md"));
        QTRY_VERIFY(handoffItem(window, "openHandoffThread")->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(browser.opened, QList<QUrl>{QUrl("http://127.0.0.1:3773/e/t-9")});
        QTest::keyClick(window, Qt::Key_Tab);
        QTest::keyClick(window, Qt::Key_Space);
        QCOMPARE(QGuiApplication::clipboard()->text(), QString("t-9"));

        auto *reviewTab = handoffItem(window, "reviewTab");
        reviewTab->forceActiveFocus(Qt::TabFocusReason);
        QTest::keyClick(window, Qt::Key_Space);
        QTRY_COMPARE(handoffText(window, "handoffTitle"), QString("Ask Grok for a review"));
        QCOMPARE(handoffText(window, "handoffTarget"), QString("grok is installed"));
        QCOMPARE(handoffText(window, "reviewWorktreeLine"), QString("feat/busy  ·  /w/busy"));
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(handoffItem(window, "reviewWorktree")->hasActiveFocus());
        const auto kinds = items(handoffContent(window), "reviewKind");
        QCOMPARE(kinds.size(), 3);
        QTest::keyClick(window, Qt::Key_Tab);
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(kinds.at(1)->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Return);
        QTRY_VERIFY(kinds.at(1)->property("checked").toBool() && !kinds.at(0)->property("checked").toBool());
        QTest::keyClick(window, Qt::Key_Tab);
        QTest::keyClick(window, Qt::Key_Tab);
        QTRY_VERIFY(handoffItem(window, "reviewQuestion")->hasActiveFocus());
        QTest::keyClick(window, 'x');
        QTest::keyClick(window, Qt::Key_Return, Qt::ControlModifier);
        QCOMPARE(backend.review()->phase(), QString("running"));
        QTRY_COMPARE(backend.review()->phase(), QString("done"));
        QCOMPARE(fileText(dir.filePath("question")), QByteArray("x"));
        QCOMPARE(handoffText(window, "reviewDone"), QString("Grok reviewed feat/busy."));
        QCOMPARE(handoffText(window, "reviewOutput"), QString("Looks risky.\n\n1. a.txt:2"));
        QCOMPARE(handoffText(window, "reviewPath"), QString("Report: /state/delegations/review.md"));
        QTRY_VERIFY(handoffItem(window, "copyHandoffResult")->hasActiveFocus());
        QTest::keyClick(window, Qt::Key_Return);
        QCOMPARE(QGuiApplication::clipboard()->text(), QString("/state/delegations/review.md"));
        QCOMPARE(handoffText(window, "copyHandoffResult"), QString("Copied"));
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!handoffOpen(window));

        QCOMPARE(backend.page(), QString("board"));
        QCOMPARE(logLines(dir.filePath("log")), QStringList({"t3-handoff --thread=t-1 --provider xai --next=- --json",
                                                            "delegate --provider xai --kind security-review --path=/w/busy --prompt=- --json"}));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void handoffDialogShowsAResultThatArrivedWhileClosedAndAMissingCli() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", handoffHealth(dir.path(), "exit 1", "sleep 0.3; echo 'Not signed in.' >&2; exit 1").toUtf8());
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        backend.applyStatus(routingStatusPayload());
        QTRY_VERIFY(passWorkButton(window, "openai"));
        const auto open = [&](const QString &provider) { return QMetaObject::invokeMethod(passWorkButton(window, provider), "clicked"); };
        QVERIFY(open("openai"));
        QVERIFY(flowsReady({backend.handoff(), backend.review()}));
        handoffDialog(window)->setProperty("tab", "review");
        handoffItem(window, "reviewQuestion")->setProperty("text", "Is it safe?");
        QVERIFY(QMetaObject::invokeMethod(handoffItem(window, "startHandoff"), "clicked"));
        QCOMPARE(backend.review()->phase(), QString("running"));
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!handoffOpen(window));
        QTRY_COMPARE(backend.review()->phase(), QString("failed"));
        QVERIFY(open("openai"));
        QTRY_COMPARE(handoffText(window, "handoffError"), QString("Could not finish the review."));
        QCOMPARE(handoffText(window, "handoffDetail"), QString("Not signed in."));
        QCOMPARE(handoffItem(window, "reviewQuestion")->property("text").toString(), QString("Is it safe?"));
        QVERIFY(handoffItem(window, "startHandoff")->isEnabled());

        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!handoffOpen(window));
        QVERIFY(open("google"));
        QVERIFY(flowsReady({backend.handoff(), backend.review()}));
        QCOMPARE(handoffText(window, "handoffTitle"), QString("Hand off work to Gemini"));
        handoffDialog(window)->setProperty("tab", "review");
        QTRY_COMPARE(handoffText(window, "handoffTarget"), QString("gemini is not installed"));
        QVERIFY(handoffText(window, "handoffProblem").contains("gemini"));
        QVERIFY(!handoffItem(window, "startHandoff")->isEnabled());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void handoffDialogFitsTheSmallestWindow() {
        QTemporaryDir dir;
        const QByteArray refuse = "printf 'The worktree is on main and cannot move. %.0s' {1..22} >&2; exit 1";
        RestoreEnv bin("FLEET_HEALTH_BIN", handoffHealth(dir.path(), refuse, refuse).toUtf8());
        for (const QByteArray language : {"en", "da"}) {
            QVERIFY(write(dir.path() + "/language", language + "\n"));
            Translator translator(dir.path() + "/language");
            Theme theme(dir.path());
            Backend backend;
            QQmlApplicationEngine engine;
            QStringList warnings;
            auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
            QVERIFY(window);
            window->resize(640, 460);
            backend.applyStatus(routingStatusPayload());
            QTRY_VERIFY(passWorkButton(window, "xai"));
            QVERIFY(QMetaObject::invokeMethod(passWorkButton(window, "xai"), "clicked"));
            QVERIFY(flowsReady({backend.handoff(), backend.review()}));
            backend.handoff()->applyChoices(handoffThreadsPayload("\"stopped\""));
            const auto fits = [&](const QString &state, const QStringList &names) {
                QTest::qWait(100);
                auto *content = handoffContent(window);
                for (const QString &name : names) {
                    auto *found = handoffItem(window, name);
                    QVERIFY2(found && effectivelyVisible(found), qPrintable(state + " does not show " + name));
                    const QRectF box = found->mapRectToItem(content, QRectF(0, 0, found->width(), found->height()));
                    QVERIFY2(box.top() >= -0.5 && box.bottom() <= content->height() + 0.5 && box.height() > 8 && box.right() <= content->width() + 0.5,
                             qPrintable(QString("%1 %2: %3 spans %4 to %5 of %6").arg(QString(language), state, name).arg(box.top()).arg(box.bottom()).arg(content->height())));
                }
            };
            fits("ready", {"handoffTitle", "handoffThread", "handoffProblem", "handoffNext", "startHandoff", "closeHandoff"});
            backend.startHandoff("t-1", "xai", "");
            QTRY_COMPARE(backend.handoff()->phase(), QString("failed"));
            fits("failed", {"handoffTitle", "handoffNext", "handoffError", "startHandoff", "closeHandoff"});
            handoffDialog(window)->setProperty("tab", "review");
            fits("review", {"handoffTitle", "reviewWorktree", "reviewQuestion", "startHandoff", "closeHandoff"});
            backend.startReview("xai", "diff-review", "/w/busy", "");
            QTRY_COMPARE(backend.review()->phase(), QString("failed"));
            fits("review failed", {"handoffTitle", "reviewQuestion", "handoffError", "startHandoff", "closeHandoff"});
            backend.review()->applyResult(REVIEWED);
            fits("reviewed", {"handoffTitle", "reviewOutput", "reviewPath", "copyHandoffResult", "closeHandoff"});
        }
    }

    void handoffDialogTextReadsOnEveryOmarchyTheme() {
        QStringList problems = handoffContrastProblems("fallback", {});
        problems += handoffContrastProblems("matte-black", "mode = \"dark\"\naccent = \"#e68e0d\"\nforeground = \"#bebebe\"\n"
                                                           "background = \"#121212\"\nselection_background = \"#515151\"\n"
                                                           "color1 = \"#D35F5F\"\ncolor2 = \"#FFC107\"\ncolor3 = \"#b91c1c\"\n"
                                                           "color7 = \"#bebebe\"\ncolor8 = \"#8a8a8d\"\n");
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray official = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(official.size(), 24);
        for (const QJsonValue &value : official)
            problems += handoffContrastProblems("official " + value.toObject().value("name").toString(), omarchyColorsToml(value.toObject()));
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void everyPaletteReadsOnEveryOmarchyTheme() {
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        const QJsonArray official = QJsonDocument::fromJson(fixture.readAll()).array();
        QCOMPARE(official.size(), 24);
        QStringList problems;
        int light = 0;
        for (const QJsonValue &value : official) {
            const QJsonObject json = value.toObject();
            const QString name = json.value("name").toString();
            QTemporaryDir dir;
            QVERIFY(QDir(dir.path()).mkpath("theme") && write(dir.path() + "/theme/colors.toml", omarchyColorsToml(json)));
            Theme theme(dir.path());
            light += theme.light() ? 1 : 0;
            for (const QString &palette : {QString("default"), QString("colorblind"), QString("high-contrast")}) {
                theme.setPalette(palette);
                QCOMPARE(theme.palette(), palette);
                const QColor ground = theme.background();
                QList<QPair<QString, QColor>> inks{{"foreground", theme.foreground()}, {"secondary", theme.secondary()},
                                                   {"warning", theme.severityInk("warning")}, {"urgent", theme.severityInk("urgent")}};
                for (const char *state : {"normal", "slower", "failing", "learning", "idle", "notReporting"})
                    inks.append({state, theme.statusInk(state)});
                for (const auto &ink : inks)
                    if (contrastRatio(ink.second, ground) < 4.5)
                        problems << QString("%1 %2 %3 %4 on %5 is %6:1").arg(name, palette, ink.first, ink.second.name(), ground.name())
                                        .arg(contrastRatio(ink.second, ground), 0, 'f', 2);
            }
        }
        QVERIFY(light > 0 && light < official.size());
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void colorblindAndHighContrastNeverTellStatesApartByRedAndGreen() {
        QFile fixture(QFINDTESTDATA("../../omarchy-plugin/test/fixtures/omarchy-themes.json"));
        QVERIFY(fixture.open(QIODevice::ReadOnly));
        QStringList problems;
        for (const QJsonValue &value : QJsonDocument::fromJson(fixture.readAll()).array()) {
            const QJsonObject json = value.toObject();
            QTemporaryDir dir;
            QVERIFY(QDir(dir.path()).mkpath("theme") && write(dir.path() + "/theme/colors.toml", omarchyColorsToml(json)));
            Theme theme(dir.path());
            const QColor red(json.value("red").toString()), green(json.value("green").toString());
            const QColor vendor = theme.vendorMark("anthropic");
            for (const QString &palette : {QString("colorblind"), QString("high-contrast")}) {
                theme.setPalette(palette);
                const QString where = json.value("name").toString() + " " + palette;
                const QColor good = theme.statusInk("normal"), warning = theme.statusInk("slower"), urgent = theme.statusInk("failing");
                for (const QColor &ink : {good, warning, urgent})
                    if (ink == red || ink == green)
                        problems << where + " uses the theme's red or green " + ink.name();
                if (good.hsvHue() < 185 || good.hsvHue() > 225)
                    problems << where + " good is not blue: " + good.name();
                if (warning.hsvHue() < 30 || warning.hsvHue() > 55)
                    problems << where + " warning is not amber: " + warning.name();
                if (urgent.hsvHue() < 300 || urgent.hsvHue() > 340)
                    problems << where + " urgent is not magenta: " + urgent.name();
                if (palette == QLatin1String("colorblind") && theme.vendorMark("anthropic") != vendor)
                    problems << where + " changed a vendor colour";
            }
        }
        QVERIFY2(problems.isEmpty(), qPrintable(problems.join('\n')));
    }

    void highContrastPaintsBlackOrWhiteSurfacesAndTheDefaultKeepsTheTheme() {
        QTemporaryDir dir;
        QVERIFY(QDir(dir.path()).mkpath("theme"));
        QVERIFY(write(dir.path() + "/theme/colors.toml", "background = \"#1e1e2e\"\nforeground = \"#cdd6f4\"\nselection_background = \"#585b70\"\n"));
        Theme theme(dir.path());
        QSignalSpy changed(&theme, &Theme::changed);
        theme.setPalette("high-contrast");
        QCOMPARE(changed.count(), 1);
        QCOMPARE(theme.background(), QColor("#000000"));
        QCOMPARE(theme.foreground(), QColor("#ffffff"));
        QCOMPARE(theme.colors().value("selection").value<QColor>(), QColor("#8a8a8a"));
        theme.setPalette("not-a-palette");
        QCOMPARE(theme.palette(), QString("high-contrast"));
        QCOMPARE(changed.count(), 1);
        theme.setPalette("colorblind");
        QCOMPARE(theme.background(), QColor("#1e1e2e"));
        QCOMPARE(theme.statusInk("normal"), QColor("#8fd3ff"));
        theme.setPalette("default");
        QCOMPARE(theme.background(), QColor("#1e1e2e"));
        QCOMPARE(theme.roleInk("good", QColor("#123456")), QColor("#123456"));
    }

    void preferencesFallBackToDefaultsFieldByField() {
        const Preferences::Values defaults;
        QCOMPARE(defaults.palette, QString("default"));
        QCOMPARE(defaults.textScale, 100);
        QCOMPARE(defaults.strongBorders, false);
        QCOMPARE(defaults.focusRings, true);
        QCOMPARE(defaults.reducedMotion, false);
        QCOMPARE(defaults.autoHideWhenHealthy, false);
        QVERIFY(Preferences::parse("") == defaults);
        QVERIFY(Preferences::parse("{not json") == defaults);
        QVERIFY(Preferences::parse("[]") == defaults);
        QVERIFY(Preferences::parse("\"colorblind\"") == defaults);
        QVERIFY(Preferences::parse("{\"version\":2,\"palette\":\"colorblind\"}") == defaults);
        QVERIFY(Preferences::parse("{\"version\":\"1\",\"palette\":\"colorblind\"}") == defaults);
        QByteArray huge = "{\"palette\":\"colorblind\",\"pad\":\"";
        huge += QByteArray(Preferences::MaxBytes, 'x') + "\"}";
        QVERIFY(Preferences::parse(huge) == defaults);

        const auto all = Preferences::parse("{\"version\":1,\"palette\":\"high-contrast\",\"textScale\":130,\"strongBorders\":true, \"focusRings\":false,\"reducedMotion\":true,\"autoHideWhenHealthy\":true,\"unknown\":{\"x\":1}}");
        QCOMPARE(all.palette, QString("high-contrast"));
        QCOMPARE(all.textScale, 130);
        QVERIFY(all.strongBorders && !all.focusRings && all.reducedMotion && all.autoHideWhenHealthy);

        const auto mixed = Preferences::parse("{\"palette\":\"purple\",\"textScale\":120,\"strongBorders\":\"yes\",\"reducedMotion\":true,\"autoHideWhenHealthy\":1}");
        QCOMPARE(mixed.palette, QString("default"));
        QCOMPARE(mixed.textScale, 100);
        QCOMPARE(mixed.strongBorders, false);
        QCOMPARE(mixed.reducedMotion, true);
        QCOMPARE(mixed.autoHideWhenHealthy, false);
        QCOMPARE(Preferences::parse("{\"textScale\":115}").textScale, 115);
        QCOMPARE(Preferences::parse("{\"textScale\":115.5}").textScale, 100);
        QVERIFY(Preferences::parse(Preferences::serialize(all)) == all);
    }

    void preferencesLiveInTheConfigFolderUnlessTheEnvironmentSaysOtherwise() {
        RestoreEnv home("HOME", "/home/someone");
        {
            RestoreEnv file("TRACEFLEET_HEALTH_PREFERENCES_FILE", "/tmp/elsewhere.json");
            QCOMPARE(Preferences::defaultPath(), QString("/tmp/elsewhere.json"));
        }
        RestoreEnv file("TRACEFLEET_HEALTH_PREFERENCES_FILE", "");
        {
            RestoreEnv config("XDG_CONFIG_HOME", "/xdg");
            QCOMPARE(Preferences::defaultPath(), QString("/xdg/tracefleet-health/preferences.json"));
        }
        RestoreEnv relative("XDG_CONFIG_HOME", "relative/config");
        QCOMPARE(Preferences::defaultPath(), QDir::homePath() + "/.config/tracefleet-health/preferences.json");
    }

    void theTopBarIconIsShownUntilAutoHideIsTurnedOn() {
        QTemporaryDir dir;
        Preferences preferences(dir.path() + "/missing/preferences.json");
        QCOMPARE(preferences.autoHideWhenHealthy(), false);
        QVERIFY(!QFileInfo::exists(preferences.path()));
        preferences.setAutoHideWhenHealthy(true);
        QFile file(preferences.path());
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(QJsonDocument::fromJson(file.readAll()).object().value("autoHideWhenHealthy").toBool(), true);
    }

    void preferencesSavePrivatelyAndRoundTrip() {
        QTemporaryDir dir;
        const QString path = dir.path() + "/config/tracefleet-health/preferences.json";
        Preferences preferences(path);
        QSignalSpy changed(&preferences, &Preferences::changed);
        preferences.setPalette("colorblind");
        preferences.setTextScale(115);
        preferences.setTextScale(121);
        preferences.setStrongBorders(true);
        preferences.setPalette("nonsense");
        QCOMPARE(changed.count(), 3);
        QCOMPARE(QFileInfo(path).permissions(), QFile::ReadOwner | QFile::WriteOwner | QFile::ReadUser | QFile::WriteUser);
        QCOMPARE(QFileInfo(QFileInfo(path).absolutePath()).permissions(),
                 QFile::ReadOwner | QFile::WriteOwner | QFile::ExeOwner | QFile::ReadUser | QFile::WriteUser | QFile::ExeUser);
        Preferences again(path);
        QCOMPARE(again.palette(), QString("colorblind"));
        QCOMPARE(again.textScale(), 115);
        QCOMPARE(again.strongBorders(), true);
        QCOMPARE(again.focusRings(), true);
        QVERIFY(QDir(QFileInfo(path).absolutePath()).entryList(QDir::Files | QDir::Hidden).size() == 1);
    }

    void aSymlinkedPreferencesFileIsNeitherReadNorWritten() {
        QTemporaryDir dir;
        const QString target = dir.path() + "/target.json";
        QVERIFY(write(target, "{\"version\":1,\"palette\":\"colorblind\"}"));
        const QString path = dir.path() + "/preferences.json";
        QVERIFY(QFile::link(target, path));
        Preferences preferences(path);
        QCOMPARE(preferences.palette(), QString("default"));
        QVERIFY(!preferences.save(Preferences::Values{}));
        preferences.setPalette("high-contrast");
        QVERIFY(QFileInfo(path).isSymLink());
        QFile file(target);
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(file.readAll(), QByteArray("{\"version\":1,\"palette\":\"colorblind\"}"));
    }

    void anOutsideEditToThePreferencesShowsLive() {
        QTemporaryDir dir;
        const QString path = dir.path() + "/tracefleet-health/preferences.json";
        Preferences preferences(path);
        QSignalSpy changed(&preferences, &Preferences::changed);
        Preferences other(path);
        other.setReducedMotion(true);
        QTRY_COMPARE(preferences.reducedMotion(), true);
        QVERIFY(write(path, "{\"version\":1,\"palette\":\"high-contrast\"}"));
        QTRY_COMPARE(preferences.palette(), QString("high-contrast"));
        QCOMPARE(preferences.reducedMotion(), false);
        QVERIFY(write(path, "{ broken"));
        QTRY_COMPARE(preferences.palette(), QString("default"));
        QVERIFY(changed.count() >= 3);
    }

    void theDisplayDialogWritesEveryChoice() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(dir.path() + "/preferences.json");
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        QObject *display = window->findChild<QObject *>("display");
        QVERIFY(display);
        QVERIFY(!display->property("visible").toBool());
        QTest::keyClick(window, Qt::Key_D);
        QTRY_VERIFY(display->property("visible").toBool());
        auto *content = display->property("contentItem").value<QQuickItem *>();
        QVERIFY(content);
        const auto click = [&](const QString &name) {
            QQuickItem *control = item(content, name);
            QVERIFY2(control, qPrintable(name));
            QTRY_VERIFY(control->width() > 0);
            QTest::mouseClick(window, Qt::LeftButton, {}, control->mapToScene(QPointF(control->width() / 2, control->height() / 2)).toPoint());
        };
        QTest::qWait(400);
        click("autoHideSwitch");
        QTRY_COMPARE(preferences.autoHideWhenHealthy(), true);
        click("strongBordersSwitch");
        QTRY_COMPARE(preferences.strongBorders(), true);
        click("reducedMotionSwitch");
        QTRY_COMPARE(preferences.reducedMotion(), true);
        click("focusRingsSwitch");
        QTRY_COMPARE(preferences.focusRings(), false);
        click("textScale115");
        QTRY_COMPARE(preferences.textScale(), 115);
        QVERIFY(QMetaObject::invokeMethod(item(content, "paletteChoice"), "picked", Q_ARG(QString, "colorblind")));
        QCOMPARE(preferences.palette(), QString("colorblind"));
        QFile file(preferences.path());
        QVERIFY(file.open(QIODevice::ReadOnly));
        const Preferences::Values saved = Preferences::parse(file.readAll());
        QVERIFY(saved == preferences.values());
        QTest::keyClick(window, Qt::Key_Escape);
        QTRY_VERIFY(!display->property("visible").toBool());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void displayChoicesChangeTheBoard() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(dir.path() + "/preferences.json");
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        backend.applyStatus("{\"summary\":\"x\",\"providers\":[ {\"id\":\"openai\",\"name\":\"Codex\",\"state\":\"failing\",\"pill\":\"Failing\",\"sentence\":\"All failed.\"}, {\"id\":\"xai\",\"name\":\"Grok\",\"state\":\"slower\",\"pill\":\"Slower than usual\",\"sentence\":\"Slow.\"}, {\"id\":\"google\",\"name\":\"Gemini\",\"state\":\"learning\",\"pill\":\"Still learning\",\"sentence\":\"New.\"}, {\"id\":\"anthropic\",\"name\":\"Claude\",\"state\":\"normal\",\"pill\":\"Normal\",\"sentence\":\"Fine.\"}, {\"id\":\"other\",\"name\":\"Other\",\"state\":\"idle\",\"pill\":\"Idle\",\"sentence\":\"Quiet.\"}, {\"id\":\"quiet\",\"name\":\"Quiet\",\"state\":\"notReporting\",\"pill\":\"Not reporting\",\"sentence\":\"Nothing.\"}]}");
        QTRY_COMPARE(items(window->contentItem(), "providerGlyph").size(), 6);
        const QHash<QString, QString> shapes{{"Failing", "\u25C6"}, {"Slower than usual", "\u25B2"}, {"Still learning", "\u25A1"},
                                            {"Normal", "\u2713"}, {"Idle", "\u25CB"}, {"Not reporting", "\u25CB"}};
        for (auto *badge : items(window->contentItem(), "providerBadge")) {
            QQuickItem *glyph = item(badge, "providerGlyph");
            QQuickItem *pill = item(badge, "providerPill");
            QVERIFY(glyph && pill);
            QCOMPARE(glyph->property("text").toString(), shapes.value(pill->property("text").toString()));
            QCOMPARE(glyph->property("color").value<QColor>(), pill->property("color").value<QColor>());
            QVERIFY(glyph->isVisible() && glyph->width() > 0);
        }

        auto *card = items(window->contentItem(), "providerCard").first();
        const auto borderWidth = [](QQuickItem *rect) { return rect->property("border").value<QObject *>()->property("width").toReal(); };
        QCOMPARE(borderWidth(card), 1.0);
        QCOMPARE(borderWidth(items(window->contentItem(), "providerBadge").first()), 1.0);
        preferences.setStrongBorders(true);
        QCOMPARE(borderWidth(card), 2.0);
        QCOMPARE(borderWidth(items(window->contentItem(), "providerBadge").first()), 2.0);

        auto *name = items(window->contentItem(), "providerName").first();
        QCOMPARE(name->property("font").value<QFont>().pixelSize(), 18);
        auto *sentence = items(window->contentItem(), "providerSentence").first();
        QObject *range = window->findChild<QObject *>("rangeFilter");
        QCOMPARE(sentence->property("font").value<QFont>().pixelSize(), 14);
        QCOMPARE(range->property("font").value<QFont>().pixelSize(), 16);
        preferences.setTextScale(130);
        QTRY_COMPARE(name->property("font").value<QFont>().pixelSize(), 23);
        QCOMPARE(sentence->property("font").value<QFont>().pixelSize(), 18);
        QCOMPARE(range->property("font").value<QFont>().pixelSize(), 21);
        QTRY_VERIFY(name->property("implicitWidth").toReal() <= name->width() + 0.5);
        preferences.setTextScale(100);
        QTRY_COMPARE(name->property("font").value<QFont>().pixelSize(), 18);
        QCOMPARE(sentence->property("font").value<QFont>().pixelSize(), 14);
        QCOMPARE(range->property("font").value<QFont>().pixelSize(), 16);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void keyboardFocusShowsARingUnlessItIsTurnedOff() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(dir.path() + "/preferences.json");
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        QQuickItem *tab = item(window->contentItem(), "usageTab");
        QQuickItem *ring = item(tab, "focusRing");
        QVERIFY(ring);
        QVERIFY(!ring->isVisible());
        tab->forceActiveFocus(Qt::TabFocusReason);
        QTRY_VERIFY(ring->isVisible());
        QCOMPARE(ring->property("border").value<QObject *>()->property("width").toReal(), 2.0);
        QCOMPARE(ring->property("border").value<QObject *>()->property("color").value<QColor>(), theme.foreground());
        QVERIFY(contrastRatio(theme.foreground(), theme.background()) >= 4.5);
        QVERIFY(ring->width() > tab->width());
        preferences.setFocusRings(false);
        QVERIFY(!ring->isVisible());
        preferences.setFocusRings(true);
        QVERIFY(ring->isVisible());
        QQuickItem *board = item(window->contentItem(), "boardTab");
        board->forceActiveFocus(Qt::MouseFocusReason);
        QTRY_VERIFY(!ring->isVisible());
        QVERIFY(!item(board, "focusRing")->isVisible());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void calmMotionDropsPopupTransitions() {
        QTemporaryDir dir;
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(dir.path() + "/preferences.json");
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        QList<QObject *> popups{window->findChild<QObject *>("help"), window->findChild<QObject *>("display")};
        QObject *range = window->findChild<QObject *>("rangeFilter");
        QVERIFY(range);
        popups << range->property("popup").value<QObject *>();
        const auto animates = [&](bool expected) {
            for (QObject *popup : popups) {
                QVERIFY(popup);
                for (const char *name : {"enter", "exit"}) {
                    auto *transition = popup->property(name).value<QObject *>();
                    QVERIFY2(transition, qPrintable(popup->objectName() + " " + name));
                    QCOMPARE(transition->property("enabled").toBool(), expected);
                }
            }
        };
        animates(true);
        preferences.setReducedMotion(true);
        animates(false);
        QObject *display = popups[1];
        QVERIFY(QMetaObject::invokeMethod(display, "open"));
        QTRY_VERIFY(display->property("opened").toBool());
        preferences.setReducedMotion(false);
        animates(true);
        QVERIFY(QMetaObject::invokeMethod(display, "close"));
        QTRY_VERIFY(!display->property("visible").toBool());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void sessionsAndTheFleetMapShowAShapeBesideEveryStatus() {
        QTemporaryDir dir;
        RestoreEnv bin("FLEET_HEALTH_BIN", "/no/such/tracefleet-health");
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings);
        QVERIFY(window);
        QJsonArray rows;
        for (const char *status : {"failed", "stuck", "running", "finished"})
            rows.append(QJsonObject{{"id", QString("xai:%1").arg(status)}, {"provider", "xai"}, {"model", "grok-4.7"},
                                    {"status", status}, {"startMs", 1765976340000.0}, {"durationMs", 1000}, {"errorCount", 0},
                                    {"tokens", QJsonObject{{"processed", 10}}}, {"cost", QJsonObject{{"kind", "priced"}, {"usd", 0.01}}}});
        backend.setPage("sessions");
        backend.applySessions(QJsonDocument(QJsonObject{{"range", "24h"}, {"sessionCount", 4}, {"nowMs", 1765976400000.0},
                                                        {"sessions", rows}}).toJson());
        QTRY_COMPARE(items(window->contentItem(), "sessionGlyph").size(), 4);
        const QHash<QString, QString> sessionShapes{{"Failed", "\u25C6"}, {"Stuck", "\u25B2"}, {"Running", "\u2713"}, {"Finished", "\u25CF"}};
        for (auto *cell : items(window->contentItem(), "sessionStatus")) {
            QQuickItem *glyph = item(cell, "sessionGlyph");
            QVERIFY(glyph);
            const QString label = cell->property("text").toString();
            QVERIFY2(sessionShapes.contains(label), qPrintable(label));
            QCOMPARE(glyph->property("text").toString(), sessionShapes.value(label));
            QVERIFY2(glyph->property("text").toString() != QStringLiteral("\u25CB"), qPrintable(label + " wears the idle ring"));
            QCOMPARE(glyph->property("color").value<QColor>(), cell->property("color").value<QColor>());
            QVERIFY2(cell->property("implicitWidth").toReal() <= cell->width() + 0.5, qPrintable(label));
        }

        backend.setPage("fleet");
        backend.applyFleet(fleetPayload());
        QTRY_VERIFY(!items(window->contentItem(), "fleetGlyph").isEmpty());
        QCOMPARE(items(window->contentItem(), "fleetGlyph").size(), items(window->contentItem(), "fleetPill").size());
        QStringList shapes;
        for (auto *glyph : items(window->contentItem(), "fleetGlyph"))
            shapes << glyph->property("text").toString();
        QVERIFY(shapes.contains("\u25C6") && shapes.contains("\u25B2"));
        const auto outcomes = items(window->contentItem(), "fleetActivityOutcome");
        const auto marks = items(window->contentItem(), "fleetActivityGlyph");
        QCOMPARE(marks.size(), outcomes.size());
        for (int i = 0; i < marks.size(); ++i)
            QCOMPARE(marks[i]->property("text").toString(),
                     outcomes[i]->property("text").toString() == QLatin1String("OK") ? QString("\u2713") : QString("\u25C6"));
        QCOMPARE(items(window->contentItem(), "fleetSessionGlyph").size(), items(window->contentItem(), "fleetSessionStatus").size());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }
    void aFailedSaveKeepsThePreviousValuesAndSaysSo() {
        QTemporaryDir dir;
        const QString target = dir.path() + "/target.json";
        QVERIFY(write(target, "{\"version\":1}"));
        const QString path = dir.path() + "/preferences.json";
        QVERIFY(QFile::link(target, path));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(path);
        QSignalSpy changed(&preferences, &Preferences::changed);
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        QObject *display = window->findChild<QObject *>("display");
        QVERIFY(display);
        QTest::keyClick(window, Qt::Key_D);
        QTRY_VERIFY(display->property("visible").toBool());
        auto *content = display->property("contentItem").value<QQuickItem *>();
        QQuickItem *error = item(content, "displaySaveError");
        QVERIFY(error);
        QVERIFY(!error->isVisible());
        QQuickItem *borders = item(content, "strongBordersSwitch");
        QVERIFY(borders);
        QTest::qWait(400);
        QTest::mouseClick(window, Qt::LeftButton, {}, borders->mapToScene(QPointF(borders->width() / 2, borders->height() / 2)).toPoint());
        QTRY_VERIFY(preferences.saveFailed());
        QCOMPARE(preferences.strongBorders(), false);
        QCOMPARE(changed.count(), 0);
        QTRY_COMPARE(borders->property("checked").toBool(), false);
        QTRY_VERIFY(error->isVisible());
        QVERIFY(error->property("text").toString().contains(path));
        preferences.setPalette("colorblind");
        QCOMPARE(preferences.palette(), QString("default"));
        QFile file(target);
        QVERIFY(file.open(QIODevice::ReadOnly));
        QCOMPARE(file.readAll(), QByteArray("{\"version\":1}"));

        QVERIFY(QFile::remove(path));
        preferences.setPalette("colorblind");
        QCOMPARE(preferences.palette(), QString("colorblind"));
        QVERIFY(!preferences.saveFailed());
        QTRY_VERIFY(!error->isVisible());
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void theDisplayDialogScrollsAtTheSmallestWindowAndLargestText() {
        QTemporaryDir dir;
        const QString path = dir.path() + "/preferences.json";
        QVERIFY(write(path, "{\"version\":1,\"textScale\":130}"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(path);
        QCOMPARE(preferences.textScale(), 130);
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        window->resize(640, 460);
        QTRY_COMPARE(window->height(), 460);
        QObject *display = window->findChild<QObject *>("display");
        QVERIFY(display);
        QTest::keyClick(window, Qt::Key_D);
        QTRY_VERIFY(display->property("visible").toBool());
        QTest::qWait(400);
        const qreal top = display->property("y").toReal();
        const qreal height = display->property("height").toReal();
        QVERIFY2(top >= 0 && top + height <= window->height(), qPrintable(QString("%1 + %2").arg(top).arg(height)));
        auto *content = display->property("contentItem").value<QQuickItem *>();
        QQuickItem *scroll = item(content, "displayScroll");
        if (!scroll && content->objectName() == QLatin1String("displayScroll"))
            scroll = content;
        QVERIFY(scroll);
        const qreal overflow = scroll->property("contentHeight").toReal() - scroll->height();
        QVERIFY2(overflow > 0, qPrintable(QString::number(overflow)));
        QVERIFY(scroll->property("interactive").toBool());
        scroll->setProperty("contentY", overflow);
        QQuickItem *autoHide = item(content, "autoHideSwitch");
        QVERIFY(autoHide);
        QTRY_VERIFY(autoHide->mapToScene(QPointF(0, autoHide->height())).y() <= window->height());
        const QPointF middle = autoHide->mapToScene(QPointF(autoHide->width() / 2, autoHide->height() / 2));
        QVERIFY(middle.y() >= top && middle.y() <= top + height);
        QTest::mouseClick(window, Qt::LeftButton, {}, middle.toPoint());
        QTRY_COMPARE(preferences.autoHideWhenHealthy(), true);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }

    void theDisplayControlsFollowALiveReloadAfterAClick() {
        QTemporaryDir dir;
        const QString path = dir.path() + "/preferences.json";
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(path);
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        QObject *display = window->findChild<QObject *>("display");
        QVERIFY(display);
        QTest::keyClick(window, Qt::Key_D);
        QTRY_VERIFY(display->property("visible").toBool());
        auto *content = display->property("contentItem").value<QQuickItem *>();
        QTest::qWait(400);
        const auto click = [&](const QString &name) {
            QQuickItem *control = item(content, name);
            QVERIFY2(control, qPrintable(name));
            QTest::mouseClick(window, Qt::LeftButton, {}, control->mapToScene(QPointF(control->width() / 2, control->height() / 2)).toPoint());
        };
        click("strongBordersSwitch");
        QTRY_COMPARE(preferences.strongBorders(), true);
        click("textScale115");
        QTRY_COMPARE(preferences.textScale(), 115);
        QTRY_VERIFY(item(content, "textScale115")->property("checked").toBool());

        QVERIFY(write(path, "{\"version\":1,\"textScale\":130,\"strongBorders\":false,\"autoHideWhenHealthy\":true}"));
        QTRY_COMPARE(preferences.textScale(), 130);
        QTRY_COMPARE(item(content, "strongBordersSwitch")->property("checked").toBool(), false);
        QTRY_COMPARE(item(content, "autoHideSwitch")->property("checked").toBool(), true);
        QTRY_COMPARE(item(content, "textScale130")->property("checked").toBool(), true);
        QCOMPARE(item(content, "textScale115")->property("checked").toBool(), false);
        QCOMPARE(item(content, "textScale100")->property("checked").toBool(), false);
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }
    void keyboardFocusScrollsTheDisplayDialogToTheFocusedControl() {
        QTemporaryDir dir;
        const QString path = dir.path() + "/preferences.json";
        QVERIFY(write(path, "{\"version\":1,\"textScale\":130}"));
        Translator translator(dir.path() + "/language");
        Theme theme(dir.path());
        Backend backend;
        Preferences preferences(path);
        QQmlApplicationEngine engine;
        QStringList warnings;
        auto *window = showMain(&engine, &translator, &theme, &backend, &warnings, &preferences);
        QVERIFY(window);
        window->resize(640, 460);
        QTRY_COMPARE(window->height(), 460);
        QObject *display = window->findChild<QObject *>("display");
        QVERIFY(display);
        QTest::keyClick(window, Qt::Key_D);
        QTRY_VERIFY(display->property("visible").toBool());
        QTest::qWait(400);
        auto *content = display->property("contentItem").value<QQuickItem *>();
        QQuickItem *scroll = item(content, "displayScroll");
        if (!scroll && content->objectName() == QLatin1String("displayScroll"))
            scroll = content;
        QVERIFY(scroll);
        QCOMPARE(scroll->property("contentY").toReal(), 0.0);
        QQuickItem *autoHide = item(content, "autoHideSwitch");
        QVERIFY(autoHide);
        QVERIFY(autoHide->mapToItem(scroll, QPointF(0, autoHide->height())).y() > scroll->height());
        for (int i = 0; i < 20 && !autoHide->hasActiveFocus(); ++i)
            QTest::keyClick(window, Qt::Key_Tab);
        QVERIFY(autoHide->hasActiveFocus());
        QTRY_VERIFY(scroll->property("contentY").toReal() > 0);
        const qreal top = autoHide->mapToItem(scroll, QPointF(0, 0)).y();
        QVERIFY2(top >= 0 && top + autoHide->height() <= scroll->height(), qPrintable(QString::number(top)));
        for (int i = 0; i < 20 && !item(content, "textScale100")->hasActiveFocus(); ++i)
            QTest::keyClick(window, Qt::Key_Backtab);
        QQuickItem *small = item(content, "textScale100");
        QVERIFY(small->hasActiveFocus());
        const qreal smallTop = small->mapToItem(scroll, QPointF(0, 0)).y();
        QVERIFY2(smallTop >= 0 && smallTop + small->height() <= scroll->height(), qPrintable(QString::number(smallTop)));
        QVERIFY2(warnings.isEmpty(), qPrintable(warnings.join('\n')));
    }
};

QTEST_MAIN(FleetHealthTests)
#include "fleet-health_tests.moc"
