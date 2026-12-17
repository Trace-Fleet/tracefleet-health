import QtQuick
import QtQuick.Controls
import QtQuick.Controls.Material
import QtQuick.Layouts

Item {
    id: root
    property var usage: ({})
    property string metric: "cost"
    property string usageError: ""
    property string usageDetail: ""
    property bool lightSurface: false

    readonly property var totals: usage.totals || {}
    readonly property var totalCost: usage.totalCost || {}
    readonly property var vendors: usage.vendors || []
    readonly property var series: usage.series || []
    readonly property var byType: usage.byType || {}
    readonly property var breakdown: usage.breakdown || []
    readonly property var limits: usage.limits || []
    readonly property int sessionCount: Number(usage.sessionCount || 0)
    readonly property var vendorColors: ({
        anthropic: "#D97706",
        xai: "#2563EB",
        openai: "#16A34A",
        google: "#DC2626"
    })

    function formatTokens(n) {
        return Number(n || 0).toLocaleString(Qt.locale(), "f", 0)
    }

    function formatUsd(n) {
        return "$" + Number(n || 0).toLocaleString(Qt.locale(), "f", 2)
    }

    function costPresentation() {
        return usage.costPresentation || {}
    }

    function withUnpricedNote(label, presentation, vendorScoped) {
        var partial = presentation && presentation.partial === true
        var unpriced = 0
        if (presentation && presentation.unpricedTokens != null)
            unpriced = Number(presentation.unpricedTokens)
        else if (!vendorScoped)
            unpriced = Number(usage.unpricedTokens || 0)
        if (vendorScoped) {
            if (!partial)
                return label
        } else if (!partial && totalCost.kind !== "partial") {
            return label
        }
        if (unpriced > 0)
            return label + "  ·  " + formatTokens(unpriced) + " " + qsTr("unpriced")
        return label
    }

    function costLabel() {
        var presentation = costPresentation()
        var kind = presentation.headlineKind || ""
        if (kind === "local")
            return qsTr("no cost")
        if (kind === "unpriced")
            return qsTr("unpriced")
        if (kind === "plan") {
            var planLabel = qsTr("Plan usage")
            if (presentation.apiEquivalentUsd != null)
                planLabel += "  ·  " + qsTr("API-equivalent") + "  " + formatUsd(presentation.apiEquivalentUsd)
            return withUnpricedNote(planLabel, presentation)
        }
        if (kind === "prepaid") {
            var prepaidLabel = qsTr("Prepaid")
            if (presentation.usd != null)
                prepaidLabel += "  ·  " + formatUsd(presentation.usd)
            return withUnpricedNote(prepaidLabel, presentation)
        }
        if (kind === "api") {
            var apiLabel = qsTr("API spend")
            if (presentation.usd != null)
                apiLabel += "  ·  " + formatUsd(presentation.usd)
            return withUnpricedNote(apiLabel, presentation)
        }
        if (kind === "mixed") {
            var mixedLabel = qsTr("Usage")
            if (presentation.usd != null)
                mixedLabel += "  ·  " + formatUsd(presentation.usd)
            return withUnpricedNote(mixedLabel, presentation)
        }
        if (totalCost.kind === "unpriced" || totalCost.usd == null)
            return qsTr("unpriced")
        return withUnpricedNote(qsTr("Usage") + "  ·  " + formatUsd(totalCost.usd), presentation)
    }

    function headline() {
        if (metric === "tokens")
            return formatTokens(totals.processed) + "  ·  " + qsTr("%n sessions", "", sessionCount)
        return costLabel() + "  ·  " + qsTr("%n sessions", "", sessionCount)
    }

    function vendorAmount(row) {
        if (metric === "tokens") {
            if ((row.tokens ? row.tokens.processed : 0) === 0 && row.cost && row.cost.kind === "unpriced")
                return qsTr("unpriced")
            return formatTokens(row.tokens ? row.tokens.processed : 0)
        }
        var presentation = row.costPresentation || {}
        if (presentation.primaryKind === "local")
            return qsTr("no cost")
        if (presentation.primaryKind === "plan") {
            var planLabel = presentation.primaryLabel || qsTr("Plan")
            if (presentation.apiEquivalentUsd != null)
                planLabel += "  ·  " + qsTr("API-equivalent") + "  " + formatUsd(presentation.apiEquivalentUsd)
            return withUnpricedNote(planLabel, presentation, true)
        }
        if (presentation.primaryKind === "prepaid") {
            var prepaidLabel = qsTr("Prepaid")
            if (presentation.usd != null)
                prepaidLabel += "  ·  " + formatUsd(presentation.usd)
            return withUnpricedNote(prepaidLabel, presentation, true)
        }
        if (presentation.primaryKind === "unpriced")
            return qsTr("unpriced")
        if (presentation.primaryKind === "api") {
            var apiLabel = presentation.usd != null ? formatUsd(presentation.usd) : qsTr("API spend")
            return withUnpricedNote(apiLabel, presentation, true)
        }
        if (row.cost && row.cost.kind === "unpriced")
            return qsTr("unpriced")
        return formatUsd(row.cost ? row.cost.usd : 0)
    }

    function vendorShare(row) {
        if (metric === "cost" && row.costShare != null)
            return row.costShare
        return row.share
    }

    function shareText(share) {
        return Math.round(Number(share || 0) * 100) + "%"
    }

    function seriesMax() {
        var max = 0
        for (var i = 0; i < series.length; i++) {
            var point = series[i]
            var sum = 0
            var by = point.byProvider || {}
            for (var id in by) {
                var slot = by[id]
                sum += metric === "tokens" ? Number(slot.tokens || 0) : Number(slot.costUsd || 0)
            }
            if (sum > max)
                max = sum
        }
        return max || 1
    }

    function typeMax() {
        var keys = ["input", "cacheRead", "cacheWrite", "output"]
        var max = 0
        for (var i = 0; i < keys.length; i++) {
            var row = byType[keys[i]] || {}
            var value = metric === "tokens" ? Number(row.tokens || 0) : Number(row.costUsd || 0)
            if (value > max)
                max = value
        }
        return max || 1
    }

    function resetLine(window) {
        if (!window)
            return qsTr("unknown")
        var relative = window.resetsIn || "unknown"
        var local = window.resetsAtLocal || "unknown"
        if (relative === "unknown" && local === "unknown")
            return qsTr("unknown")
        if (relative === "unknown")
            return qsTr("unknown") + "  ·  " + local
        if (local === "unknown")
            return qsTr("resets in %1").arg(relative)
        return qsTr("resets in %1").arg(relative) + "  ·  " + local
    }

    function limitStatusText(row) {
        if (row.status === "unavailable")
            return qsTr("limits unavailable")
        if (row.status === "stale")
            return qsTr("limits stale")
        return ""
    }

    function limitSourceText(row) {
        if (row.source === "omarchy")
            return qsTr("via Omarchy")
        if (row.source === "tracefleet")
            return qsTr("via TraceFleet")
        if (row.source === "local")
            return qsTr("via local")
        return ""
    }

    function limitTierText(row) {
        var tier = row.tierLabel || ""
        if (tier === "")
            return ""
        if (row.billingMode === "plan")
            return qsTr("Plan") + "  ·  " + tier
        return tier
    }

    component ProviderMark: Item {
        id: mark
        property string iconId: ""
        property string fallback: "?"
        width: 20
        height: 20
        property var candidates: backend.iconCandidates(iconId, root.lightSurface)
        property int candidateIndex: 0
        onIconIdChanged: candidateIndex = 0

        Image {
            id: markImage
            anchors.fill: parent
            source: mark.candidateIndex < mark.candidates.length ? mark.candidates[mark.candidateIndex] : ""
            fillMode: Image.PreserveAspectFit
            sourceSize.width: 40
            sourceSize.height: 40
            onStatusChanged: if (status === Image.Error && mark.candidateIndex < mark.candidates.length)
                Qt.callLater(function() { mark.candidateIndex++ })
        }

        Label {
            anchors.centerIn: parent
            visible: markImage.status !== Image.Ready
            text: mark.fallback
            font.pixelSize: 12
            color: theme.foreground
        }
    }

    ScrollView {
        id: scroll
        anchors.fill: parent
        clip: true
        contentWidth: availableWidth

        ColumnLayout {
            width: scroll.availableWidth
            spacing: 16

            Label {
                objectName: "usageError"
                Layout.fillWidth: true
                visible: root.usageError !== ""
                text: root.usageError
                color: theme.colors.red || theme.foreground
                wrapMode: Text.Wrap
            }

            Label {
                objectName: "usageDetail"
                Layout.fillWidth: true
                visible: root.usageDetail !== ""
                text: root.usageDetail
                color: theme.colors.muted || theme.foreground
                wrapMode: Text.Wrap
            }

            Label {
                objectName: "usageHeadline"
                Layout.fillWidth: true
                visible: root.usageError === "" && root.metric !== "limits"
                text: root.headline()
                font.pixelSize: 26
                wrapMode: Text.Wrap
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 8
                visible: root.metric !== "limits" && root.vendors.length > 0

                Repeater {
                    model: root.vendors
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 12

                        ProviderMark {
                            iconId: modelData.iconId || ""
                            fallback: (backend.providerLabel(modelData.provider || "") || "?").charAt(0)
                        }
                        Label {
                            Layout.fillWidth: true
                            text: backend.providerLabel(modelData.provider || "")
                                  + "  ·  " + qsTr("%n sessions", "", Number(modelData.sessions || 0))
                            elide: Text.ElideRight
                        }
                        Label {
                            text: root.vendorAmount(modelData)
                            Layout.preferredWidth: 220
                            Layout.maximumWidth: 280
                            horizontalAlignment: Text.AlignRight
                            elide: Text.ElideRight
                            wrapMode: Text.NoWrap
                        }
                        Label {
                            text: root.shareText(root.vendorShare(modelData))
                            color: theme.colors.muted || theme.foreground
                            Layout.preferredWidth: 40
                            horizontalAlignment: Text.AlignRight
                        }
                        Label {
                            visible: root.metric === "cost"
                            text: root.formatTokens(modelData.tokens ? modelData.tokens.processed : 0)
                            color: theme.colors.muted || theme.foreground
                            Layout.preferredWidth: 100
                            horizontalAlignment: Text.AlignRight
                        }
                    }
                }
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 8
                visible: root.metric !== "limits" && root.series.length > 0

                Label {
                    text: root.usage.range === "24h" ? qsTr("Hourly by vendor") : qsTr("Daily by vendor")
                    color: theme.colors.muted || theme.foreground
                }

                Row {
                    id: chartRow
                    Layout.fillWidth: true
                    height: 120
                    spacing: 2

                    Repeater {
                        model: root.series
                        delegate: Item {
                            required property var modelData
                            width: Math.max(4, (chartRow.width - Math.max(0, root.series.length - 1) * 2) / Math.max(1, root.series.length))
                            height: chartRow.height

                            Column {
                                anchors.bottom: parent.bottom
                                width: parent.width
                                spacing: 0

                                Repeater {
                                    model: {
                                        var out = []
                                        var by = modelData.byProvider || {}
                                        for (var id in by) {
                                            var slot = by[id]
                                            var value = root.metric === "tokens" ? Number(slot.tokens || 0) : Number(slot.costUsd || 0)
                                            if (value > 0)
                                                out.push({ provider: id, value: value })
                                        }
                                        return out
                                    }
                                    delegate: Rectangle {
                                        required property var modelData
                                        width: parent.width
                                        height: Math.max(1, (modelData.value / root.seriesMax()) * chartRow.height)
                                        color: root.vendorColors[modelData.provider] || theme.accent
                                    }
                                }
                            }
                        }
                    }
                }
            }

            GridLayout {
                Layout.fillWidth: true
                columns: 2
                columnSpacing: 24
                rowSpacing: 6
                visible: root.metric !== "limits" && root.usageError === ""

                Label { text: qsTr("Processed tokens"); color: theme.colors.muted || theme.foreground }
                Label { text: root.formatTokens(root.totals.processed); horizontalAlignment: Text.AlignRight; Layout.fillWidth: true }
                Label { text: qsTr("Cached input"); color: theme.colors.muted || theme.foreground }
                Label { text: root.formatTokens(root.totals.cachedInput); horizontalAlignment: Text.AlignRight; Layout.fillWidth: true }
                Label { text: qsTr("Uncached input"); color: theme.colors.muted || theme.foreground }
                Label { text: root.formatTokens(root.totals.uncachedInput); horizontalAlignment: Text.AlignRight; Layout.fillWidth: true }
                Label { text: qsTr("Output"); color: theme.colors.muted || theme.foreground }
                Label { text: root.formatTokens(root.totals.output); horizontalAlignment: Text.AlignRight; Layout.fillWidth: true }
                Label { text: qsTr("Cache savings"); color: theme.colors.muted || theme.foreground }
                Label {
                    text: root.usage.cacheSavingsUsd == null ? qsTr("unpriced") : root.formatUsd(root.usage.cacheSavingsUsd)
                    horizontalAlignment: Text.AlignRight
                    Layout.fillWidth: true
                }
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 8
                visible: root.metric !== "limits" && root.usageError === ""

                Label {
                    text: qsTr("By type")
                    color: theme.colors.muted || theme.foreground
                }

                Repeater {
                    model: [
                        { key: "input", label: qsTr("Input") },
                        { key: "cacheRead", label: qsTr("Cache read") },
                        { key: "cacheWrite", label: qsTr("Cache write") },
                        { key: "output", label: qsTr("Output") }
                    ]
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 12

                        Label {
                            text: modelData.label
                            Layout.preferredWidth: 110
                        }
                        Rectangle {
                            Layout.fillWidth: true
                            height: 10
                            radius: 2
                            color: theme.colors.selection || Qt.rgba(0, 0, 0, 0.12)

                            Rectangle {
                                width: {
                                    var row = root.byType[modelData.key] || {}
                                    var value = root.metric === "tokens" ? Number(row.tokens || 0) : Number(row.costUsd || 0)
                                    return parent.width * (value / root.typeMax())
                                }
                                height: parent.height
                                radius: 2
                                color: theme.accent
                            }
                        }
                        Label {
                            Layout.preferredWidth: 96
                            horizontalAlignment: Text.AlignRight
                            text: {
                                var row = root.byType[modelData.key] || {}
                                if (root.metric === "tokens")
                                    return root.formatTokens(row.tokens)
                                if (row.costUsd == null)
                                    return qsTr("unpriced")
                                return root.formatUsd(row.costUsd)
                            }
                        }
                    }
                }
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6
                visible: root.metric !== "limits" && root.breakdown.length > 0

                Label {
                    text: qsTr("By model")
                    color: theme.colors.muted || theme.foreground
                }

                Repeater {
                    model: root.breakdown
                    delegate: RowLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 12

                        Label {
                            Layout.fillWidth: true
                            text: (modelData.model || "") + "  ·  " + backend.providerLabel(modelData.provider || "")
                            elide: Text.ElideRight
                        }
                        Label {
                            text: root.metric === "tokens"
                                  ? root.formatTokens(modelData.tokens ? modelData.tokens.processed : 0)
                                  : (modelData.cost && modelData.cost.kind === "unpriced"
                                     ? qsTr("unpriced")
                                     : root.formatUsd(modelData.cost ? modelData.cost.usd : 0))
                        }
                    }
                }
            }

            ColumnLayout {
                objectName: "limitsPanel"
                Layout.fillWidth: true
                spacing: 12
                visible: root.metric === "limits"

                Label {
                    visible: root.limits.length === 0 && root.usageError === ""
                    text: qsTr("limits unavailable")
                    color: theme.colors.muted || theme.foreground
                }

                Repeater {
                    model: root.limits
                    delegate: ColumnLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 6

                        RowLayout {
                            Layout.fillWidth: true
                            spacing: 12
                            ProviderMark {
                                iconId: modelData.iconId || ""
                                fallback: (backend.providerLabel(modelData.provider || "") || "?").charAt(0)
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 0
                                Label {
                                    Layout.fillWidth: true
                                    text: backend.providerLabel(modelData.provider || "")
                                    font.pixelSize: 18
                                }
                                Label {
                                    visible: root.limitTierText(modelData) !== ""
                                    text: root.limitTierText(modelData)
                                    color: theme.colors.muted || theme.foreground
                                }
                            }
                            Label {
                                visible: root.limitSourceText(modelData) !== ""
                                text: root.limitSourceText(modelData)
                                color: theme.colors.muted || theme.foreground
                            }
                            Label {
                                visible: root.limitStatusText(modelData) !== ""
                                text: root.limitStatusText(modelData)
                                color: theme.colors.muted || theme.foreground
                            }
                        }

                        ColumnLayout {
                            Layout.fillWidth: true
                            spacing: 4
                            visible: modelData.status !== "unavailable"

                            Repeater {
                                model: [
                                    { title: qsTr("Session"), window: modelData.session || ({}) },
                                    { title: qsTr("Weekly"), window: modelData.weekly || ({}) },
                                    { title: qsTr("Monthly"), window: modelData.monthly || ({}) }
                                ]
                                delegate: ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    spacing: 2
                                    visible: modelData.window.percent !== undefined

                                    RowLayout {
                                        Layout.fillWidth: true
                                        Label { text: modelData.title; Layout.fillWidth: true }
                                        Label {
                                            text: Math.round(Number(modelData.window.percent || 0) * 100) + "%"
                                        }
                                        Label {
                                            text: modelData.window.pace || ""
                                            color: theme.colors.muted || theme.foreground
                                            visible: (modelData.window.pace || "") !== ""
                                        }
                                    }
                                    Rectangle {
                                        Layout.fillWidth: true
                                        height: 8
                                        radius: 2
                                        color: theme.colors.selection || Qt.rgba(0, 0, 0, 0.12)
                                        Rectangle {
                                            width: parent.width * Math.min(1, Number(modelData.window.percent || 0))
                                            height: parent.height
                                            radius: 2
                                            color: Number(modelData.window.percent || 0) >= 0.9
                                                   ? (theme.colors.red || theme.accent)
                                                   : theme.accent
                                        }
                                    }
                                    Label {
                                        objectName: "resetLine"
                                        text: root.resetLine(modelData.window)
                                        color: theme.colors.muted || theme.foreground
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
