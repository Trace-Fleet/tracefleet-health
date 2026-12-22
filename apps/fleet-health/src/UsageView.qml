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
    property string tableMode: "model"

    Connections {
        target: backend
        function onUsageChanged() { picker.close() }
        function onPageChanged() { picker.close() }
    }

    readonly property var totals: usage.totals || {}
    readonly property var totalCost: usage.totalCost || {}
    readonly property var vendors: usage.vendors || []
    readonly property var series: usage.series || []
    readonly property var byType: usage.byType || {}
    readonly property var breakdown: usage.breakdown || []
    readonly property var limits: usage.limits || []
    readonly property int sessionCount: Number(usage.sessionCount || 0)
    readonly property bool wide: width >= 780
    readonly property int columnGap: 2
    readonly property color pickerHoverFill: theme.textReadsOn(theme.colors.selection)
                                             ? theme.colors.selection : "transparent"
    // Each provider column is as wide as its widest text, so the rows line up and nothing elides while there is room.
    readonly property real vendorNameWidth: widestOf(vendorNameProbes)
    readonly property real vendorSessionsWidth: widestOf(vendorSessionsProbes)
    readonly property real vendorTokensWidth: widestOf(vendorTokensProbes)
    readonly property real vendorCostWidth: widestOf(vendorCostProbes)
    readonly property color chartTipFill: theme.textReadsOn(theme.colors.selection)
                                           ? theme.colors.selection : theme.background
    readonly property var typeKeys: [
        { key: "input", label: qsTr("Input") },
        { key: "cacheRead", label: qsTr("Cache read") },
        { key: "cacheWrite", label: qsTr("Cache write") },
        { key: "output", label: qsTr("Output") }
    ]

    function formatTokens(n) {
        return Number(n || 0).toLocaleString(Qt.locale(), "f", 0)
    }

    function formatUsd(n) {
        return "$" + Number(n || 0).toLocaleString(Qt.locale(), "f", 2)
    }

    function formatAxis(n) {
        if (metric === "tokens") {
            var value = Number(n || 0)
            if (value >= 1000000)
                return (value / 1000000).toLocaleString(Qt.locale(), "f", 1) + "M"
            if (value >= 1000)
                return (value / 1000).toLocaleString(Qt.locale(), "f", 0) + "k"
            return formatTokens(value)
        }
        return formatUsd(n)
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

    function heroAmount() {
        if (metric === "tokens")
            return formatTokens(totals.processed)
        var presentation = costPresentation()
        var kind = presentation.headlineKind || ""
        if (kind === "local")
            return qsTr("no cost")
        if (kind === "unpriced")
            return qsTr("unpriced")
        if (kind === "plan")
            return qsTr("Plan usage")
        if (kind === "prepaid")
            return presentation.usd != null ? formatUsd(presentation.usd) : qsTr("Prepaid")
        if (kind === "api")
            return presentation.usd != null ? formatUsd(presentation.usd) : qsTr("API spend")
        if (kind === "mixed")
            return presentation.usd != null ? formatUsd(presentation.usd) : qsTr("Usage")
        if (totalCost.kind === "unpriced" || totalCost.usd == null)
            return qsTr("unpriced")
        return formatUsd(totalCost.usd)
    }

    function heroCaption() {
        var presentation = costPresentation()
        var kind = presentation.headlineKind || ""
        var parts = []
        if (metric !== "tokens") {
            if (kind === "local")
                parts.push(qsTr("no cost"))
            else if (kind === "unpriced")
                parts.push(qsTr("unpriced"))
            else if (kind === "plan") {
                if (presentation.apiEquivalentUsd != null)
                    parts.push(qsTr("API-equivalent") + "  " + formatUsd(presentation.apiEquivalentUsd))
                else
                    parts.push(qsTr("Plan usage"))
            } else if (kind === "prepaid")
                parts.push(qsTr("Prepaid"))
            else if (kind === "api")
                parts.push(presentation.usd != null ? qsTr("API estimate") : qsTr("API spend"))
            else if (kind === "mixed" || (totalCost.kind !== "unpriced" && totalCost.usd != null))
                parts.push(qsTr("Usage"))
        }
        parts.push(qsTr("%n sessions", "", sessionCount))
        var unpriced = presentation.unpricedTokens != null
                ? Number(presentation.unpricedTokens)
                : Number(usage.unpricedTokens || 0)
        var partial = presentation.partial === true || totalCost.kind === "partial"
        if (metric !== "tokens" && partial && unpriced > 0)
            parts.push(formatTokens(unpriced) + "  " + qsTr("unpriced"))
        return parts.join("  ·  ")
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

    function vendorSessionsText(row) {
        return qsTr("%n sessions", "", Number(row.sessions || 0))
    }

    function vendorTokensText(row) {
        return formatTokens(row.tokens ? row.tokens.processed : 0)
    }

    function widestOf(probes) {
        var widest = 0
        for (var i = 0; i < probes.count; i++)
            widest = Math.max(widest, probes.itemAt(i).implicitWidth)
        return Math.ceil(widest)
    }

    function shareText(share) {
        return Math.round(Number(share || 0) * 100) + "%"
    }

    function vendorColor(provider) {
        return theme.colors ? theme.vendorMark(provider || "") : theme.foreground
    }

    function typeColor(index) {
        return theme.colors ? theme.typeMark(index) : theme.foreground
    }

    function ink(color) {
        return theme.contrastOn(color) >= 4.5 ? color : theme.foreground
    }

    function providerOrder() {
        var order = []
        for (var i = 0; i < vendors.length; i++)
            order.push(vendors[i].provider)
        return order
    }

    function orderedProviders(by) {
        var order = providerOrder()
        var seen = {}
        for (var i = 0; i < order.length; i++)
            seen[order[i]] = true
        for (var id in by)
            if (!seen[id])
                order.push(id)
        return order
    }

    function bucketParts(point) {
        var by = (point && point.byProvider) || {}
        var order = orderedProviders(by)
        var out = []
        for (var i = 0; i < order.length; i++) {
            var id = order[i]
            if (!by[id])
                continue
            var slot = by[id]
            var tokens = Number(slot.tokens || 0)
            var cost = slot.costUsd == null ? null : Number(slot.costUsd)
            var value = metric === "tokens" ? tokens : (cost == null ? 0 : cost)
            if (value > 0)
                out.push({ provider: id, value: value, tokens: tokens, cost: cost })
        }
        return out
    }

    function pointValue(point) {
        var parts = bucketParts(point)
        var sum = 0
        for (var i = 0; i < parts.length; i++)
            sum += parts[i].value
        return sum
    }

    function seriesMax() {
        var max = 0
        for (var i = 0; i < series.length; i++) {
            var sum = pointValue(series[i])
            if (sum > max)
                max = sum
        }
        return max || 1
    }

    function bucketLabel(startMs) {
        var date = new Date(Number(startMs || 0))
        if (usage.range === "24h")
            return date.toLocaleTimeString(Qt.locale(), "hh:mm")
        return date.toLocaleDateString(Qt.locale(), "MMM d")
    }

    function chartTitle() {
        var hourly = usage.range === "24h"
        if (metric === "tokens")
            return hourly ? qsTr("Hourly tokens") : qsTr("Daily tokens")
        return hourly ? qsTr("Hourly cost") : qsTr("Daily cost")
    }

    function bucketTip(point) {
        if (!point)
            return ""
        var by = point.byProvider || {}
        var order = orderedProviders(by)
        var lines = [bucketLabel(point.startMs)]
        var total = 0
        var tokenSum = 0
        var unpriced = false
        for (var i = 0; i < order.length; i++) {
            var id = order[i]
            if (!by[id])
                continue
            var slot = by[id]
            var tokens = Number(slot.tokens || 0)
            var cost = slot.costUsd == null ? null : Number(slot.costUsd)
            if (tokens <= 0 && !(cost > 0))
                continue
            tokenSum += tokens
            var amount
            if (metric === "tokens")
                amount = formatTokens(tokens)
            else if (cost == null) {
                amount = qsTr("unpriced")
                unpriced = true
            } else {
                amount = formatUsd(cost)
                total += cost
            }
            lines.push(backend.providerLabel(id) + "  " + amount)
        }
        if (metric === "tokens")
            lines.push(qsTr("Total") + "  " + formatTokens(tokenSum))
        else if (unpriced && total === 0)
            lines.push(qsTr("Total") + "  " + qsTr("unpriced"))
        else {
            var totalLine = qsTr("Total") + "  " + formatUsd(total)
            if (unpriced)
                totalLine += "  ·  " + qsTr("unpriced")
            lines.push(totalLine)
        }
        return lines.join("\n")
    }

    function typeValue(key) {
        var row = byType[key] || {}
        return metric === "tokens" ? Number(row.tokens || 0) : Number(row.costUsd || 0)
    }

    function typeTotal() {
        var sum = 0
        for (var i = 0; i < typeKeys.length; i++)
            sum += typeValue(typeKeys[i].key)
        return sum
    }

    function typeAmount(key) {
        var row = byType[key] || {}
        if (metric === "tokens")
            return formatTokens(row.tokens)
        if (row.costUsd == null)
            return qsTr("unpriced")
        return formatUsd(row.costUsd)
    }

    function modelUsd(row) {
        if (!row.cost || row.cost.kind === "unpriced" || row.cost.usd == null)
            return -1
        return Number(row.cost.usd)
    }

    function modelRows() {
        var rows = []
        for (var i = 0; i < breakdown.length; i++)
            rows.push(breakdown[i])
        rows.sort(function(a, b) {
            var av = metric === "tokens" ? Number(a.tokens && a.tokens.processed || 0) : modelUsd(a)
            var bv = metric === "tokens" ? Number(b.tokens && b.tokens.processed || 0) : modelUsd(b)
            return bv - av
        })
        return rows
    }

    function modelFraction(row) {
        return modelShare(row)
    }

    function modelShare(row) {
        if (metric === "tokens") {
            var processed = Number(totals.processed || 0)
            return processed > 0 ? Number(row.tokens && row.tokens.processed || 0) / processed : 0
        }
        if (!row.cost || row.cost.usd == null)
            return 0
        var total = Number(totalCost.usd || 0)
        return total > 0 ? Number(row.cost.usd) / total : 0
    }

    function modelCostText(row) {
        if (!row.cost || row.cost.kind === "unpriced" || row.cost.usd == null)
            return qsTr("unpriced")
        var text = formatUsd(row.cost.usd)
        if (row.cost.kind === "partial" && Number(row.cost.unpricedTokens || row.unpricedTokens || 0) > 0)
            text += "  ·  " + formatTokens(row.cost.unpricedTokens || row.unpricedTokens) + "  " + qsTr("unpriced")
        return text
    }

    function bucketRows() {
        var rows = []
        for (var i = 0; i < series.length; i++) {
            var point = series[i]
            var by = point.byProvider || {}
            var tokens = 0
            var cost = 0
            var unpriced = false
            var parts = bucketParts(point)
            for (var id in by) {
                tokens += Number(by[id].tokens || 0)
                if (by[id].costUsd == null)
                    unpriced = unpriced || Number(by[id].tokens || 0) > 0
                else
                    cost += Number(by[id].costUsd)
            }
            rows.push({
                startMs: point.startMs,
                label: bucketLabel(point.startMs),
                tokens: tokens,
                cost: cost,
                unpriced: unpriced && cost === 0,
                partial: unpriced && cost > 0,
                parts: parts,
                value: pointValue(point)
            })
        }
        return rows
    }

    function bucketFraction(row) {
        return Number(row.value || 0) / seriesMax()
    }

    function columnWidth() {
        var count = Math.max(1, series.length)
        return Math.max(3, (plotArea.width - Math.max(0, series.length - 1) * columnGap) / count)
    }

    function bucketAt(x) {
        if (series.length < 1)
            return -1
        var index = Math.floor(x / (columnWidth() + columnGap))
        return Math.max(0, Math.min(series.length - 1, index))
    }

    function barCenter(index) {
        return plotArea.x + index * (columnWidth() + columnGap) + columnWidth() / 2
    }

    function barTop(index) {
        if (index < 0 || index >= series.length)
            return 0
        return plotArea.y + plotArea.height * (1 - pointValue(series[index]) / seriesMax())
    }

    function bucketSessions(point) {
        return (point && point.sessions) || []
    }

    function bucketClickable(index) {
        return index >= 0 && index < series.length && bucketSessions(series[index]).length > 0
    }

    function sessionUsd(row) {
        return row.costUsd == null ? -1 : Number(row.costUsd)
    }

    function sessionOrder(a, b) {
        var tokensFirst = metric === "tokens"
        var first = tokensFirst ? Number(b.tokens || 0) - Number(a.tokens || 0) : sessionUsd(b) - sessionUsd(a)
        if (first !== 0)
            return first
        var second = tokensFirst ? sessionUsd(b) - sessionUsd(a) : Number(b.tokens || 0) - Number(a.tokens || 0)
        if (second !== 0)
            return second
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    }

    function sortedBucketSessions(index) {
        if (!bucketClickable(index))
            return []
        return bucketSessions(series[index]).slice().sort(sessionOrder)
    }

    function sessionAmount(row) {
        if (metric === "tokens")
            return formatTokens(row.tokens)
        return row.costUsd == null ? qsTr("unpriced") : formatUsd(row.costUsd)
    }

    function openSession(id) {
        picker.close()
        backend.openSessionFromUsage(id, usage.range, usage.providerFilter)
    }

    function activateBucket(index) {
        if (!bucketClickable(index)) {
            picker.close()
            return
        }
        var sessions = bucketSessions(series[index])
        if (sessions.length === 1) {
            openSession(sessions[0].id)
            return
        }
        picker.bucket = index
        picker.highlighted = 0
        picker.open()
        pickerList.positionViewAtBeginning()
    }

    function activateFocusedBucket() {
        if (!picker.visible) {
            activateBucket(chart.focusedBucket)
            return
        }
        if (picker.highlighted < picker.rows.length)
            openSession(picker.rows[picker.highlighted].id)
    }

    function stepBucket(delta) {
        if (series.length < 1)
            return
        picker.close()
        chart.focusedBucket = Math.max(0, Math.min(series.length - 1, Math.max(0, chart.focusedBucket) + delta))
    }

    function moveHighlight(delta) {
        if (!picker.visible)
            return
        picker.highlighted = Math.max(0, Math.min(picker.rows.length - 1, picker.highlighted + delta))
        pickerList.positionViewAtIndex(picker.highlighted, ListView.Contain)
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
            font.pixelSize: Math.round(12 * preferences.textScale / 100)
            color: theme.foreground
        }
    }

    // Hidden copies of the provider row texts. Their widths size the shared columns above.
    Item {
        visible: false
        Repeater {
            id: vendorNameProbes
            model: root.vendors
            Label {
                required property var modelData
                text: backend.providerLabel(modelData.provider || "")
            }
        }
        Repeater {
            id: vendorSessionsProbes
            model: root.vendors
            Label {
                required property var modelData
                text: root.vendorSessionsText(modelData)
            }
        }
        Repeater {
            id: vendorTokensProbes
            model: root.vendors
            Label {
                required property var modelData
                text: root.vendorTokensText(modelData)
            }
        }
        Repeater {
            id: vendorCostProbes
            model: root.vendors
            Label {
                required property var modelData
                text: root.vendorAmount(modelData)
            }
        }
    }

    PageScrollView {
        id: scroll
        objectName: "usageScroll"
        anchors.fill: parent
        contentWidth: availableWidth

        ColumnLayout {
            width: scroll.availableWidth
            spacing: 20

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
                color: theme.secondary
                wrapMode: Text.Wrap
            }

            GridLayout {
                objectName: "usageHero"
                Layout.fillWidth: true
                columns: root.wide ? 2 : 1
                columnSpacing: 28
                rowSpacing: 16
                visible: root.usageError === "" && root.metric !== "limits"

                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.preferredWidth: root.wide ? Math.round(root.width * 0.5) : root.width
                    Layout.alignment: Qt.AlignTop
                    spacing: 10

                    Label {
                        objectName: "usageHeadline"
                        Layout.fillWidth: true
                        text: root.heroAmount()
                        font.pixelSize: Math.round(40 * preferences.textScale / 100)
                        font.weight: Font.DemiBold
                        color: theme.foreground
                        wrapMode: Text.Wrap
                    }

                    Label {
                        objectName: "usageCaption"
                        Layout.fillWidth: true
                        text: root.heroCaption()
                        font.pixelSize: Math.round(14 * preferences.textScale / 100)
                        color: theme.secondary
                        wrapMode: Text.Wrap
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.topMargin: 8
                        spacing: 8
                        visible: root.vendors.length > 0

                        Repeater {
                            model: root.vendors
                            delegate: RowLayout {
                                required property var modelData
                                Layout.fillWidth: true
                                spacing: 8

                                Rectangle {
                                    objectName: "usageVendorSwatch"
                                    property string providerId: modelData.provider || ""
                                    Layout.preferredWidth: 4
                                    Layout.preferredHeight: 18
                                    color: root.vendorColor(modelData.provider || "")
                                }
                                ProviderMark {
                                    iconId: modelData.iconId || ""
                                    fallback: (backend.providerLabel(modelData.provider || "") || "?").charAt(0)
                                }
                                Label {
                                    objectName: "usageVendorName"
                                    text: backend.providerLabel(modelData.provider || "")
                                    elide: Text.ElideRight
                                    Layout.preferredWidth: root.vendorNameWidth
                                }
                                Label {
                                    objectName: "usageVendorSessions"
                                    text: root.vendorSessionsText(modelData)
                                    color: theme.secondary
                                    elide: Text.ElideRight
                                    Layout.preferredWidth: root.vendorSessionsWidth
                                    horizontalAlignment: Text.AlignRight
                                }
                                Label {
                                    objectName: "usageVendorShare"
                                    text: root.shareText(root.vendorShare(modelData))
                                    color: theme.secondary
                                    Layout.preferredWidth: Math.round(40 * preferences.textScale / 100)
                                    horizontalAlignment: Text.AlignRight
                                }
                                Label {
                                    objectName: "usageVendorTokens"
                                    visible: root.metric === "cost"
                                    text: root.vendorTokensText(modelData)
                                    color: theme.secondary
                                    Layout.preferredWidth: root.vendorTokensWidth
                                    horizontalAlignment: Text.AlignRight
                                }
                                Label {
                                    objectName: "usageVendorCost"
                                    text: root.vendorAmount(modelData)
                                    Layout.fillWidth: root.metric !== "tokens"
                                    Layout.preferredWidth: root.vendorCostWidth
                                    horizontalAlignment: root.metric === "tokens" ? Text.AlignRight : Text.AlignLeft
                                    elide: Text.ElideRight
                                    color: theme.foreground
                                }
                            }
                        }
                    }
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.preferredWidth: root.wide ? Math.round(root.width * 0.5) : root.width
                    Layout.alignment: Qt.AlignTop
                    spacing: 8
                    visible: root.series.length > 0

                    Label {
                        objectName: "usageChartTitle"
                        text: root.chartTitle()
                        color: theme.secondary
                        font.pixelSize: Math.round(13 * preferences.textScale / 100)
                    }

                    Item {
                        id: chart
                        objectName: "usageChart"
                        Layout.fillWidth: true
                        Layout.preferredHeight: 176
                        activeFocusOnTab: true
                        FocusRing { anchors.margins: 0 }
                        Accessible.role: Accessible.Graphic
                        Accessible.name: root.chartTitle()
                        Accessible.description: root.bucketTip(root.series[focusedBucket])

                        property int focusedBucket: -1

                        Keys.onLeftPressed: root.stepBucket(-1)
                        Keys.onRightPressed: root.stepBucket(1)
                        Keys.onUpPressed: root.moveHighlight(-1)
                        Keys.onDownPressed: root.moveHighlight(1)
                        Keys.onReturnPressed: root.activateFocusedBucket()
                        Keys.onEnterPressed: root.activateFocusedBucket()
                        Keys.onSpacePressed: root.activateFocusedBucket()
                        Keys.onShortcutOverride: function(event) {
                            if (event.key === Qt.Key_Space)
                                event.accepted = true
                        }
                        Keys.onEscapePressed: picker.close()
                        onActiveFocusChanged: {
                            if (!activeFocus) {
                                picker.close()
                                return
                            }
                            if (focusedBucket < 0 && root.series.length > 0)
                                focusedBucket = 0
                        }

                        Popup {
                            id: picker
                            Binding { target: picker.enter; property: "enabled"; value: !preferences.reducedMotion }
                            Binding { target: picker.exit; property: "enabled"; value: !preferences.reducedMotion }
                            objectName: "usageSessionPicker"
                            parent: chart
                            property int bucket: -1
                            property int highlighted: 0
                            readonly property var rows: root.sortedBucketSessions(bucket)
                            width: Math.min(300, chart.width)
                            height: pickerColumn.implicitHeight + topPadding + bottomPadding
                            padding: 8
                            modal: false
                            focus: false
                            closePolicy: Popup.CloseOnEscape | Popup.CloseOnPressOutsideParent
                            x: Math.max(0, Math.min(chart.width - width, root.barCenter(bucket) - width / 2))
                            y: Math.max(0, root.barTop(bucket) - height - 8)
                            background: Rectangle {
                                color: theme.background
                                border.width: 1
                                border.color: theme.colors.selection || theme.secondary
                                radius: theme.radius
                            }
                            contentItem: ColumnLayout {
                                id: pickerColumn
                                spacing: 6

                                Label {
                                    objectName: "usageSessionPickerTitle"
                                    Layout.fillWidth: true
                                    text: qsTr("%n sessions", "", picker.rows.length)
                                    color: theme.secondary
                                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                }

                                ListView {
                                    id: pickerList
                                    objectName: "usageSessionPickerList"
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: Math.min(picker.rows.length, 6) * 44
                                    clip: true
                                    interactive: picker.rows.length > 6
                                    model: picker.rows
                                    delegate: ItemDelegate {
                                        id: pickerRow
                                        required property var modelData
                                        required property int index
                                        objectName: "usageSessionPickerRow"
                                        width: ListView.view.width
                                        height: 44
                                        leftPadding: 10
                                        rightPadding: 10
                                        topPadding: 4
                                        bottomPadding: 4
                                        focusPolicy: Qt.NoFocus
                                        hoverEnabled: true
                                        highlighted: index === picker.highlighted
                                        onHoveredChanged: if (hovered) picker.highlighted = index
                                        onClicked: root.openSession(modelData.id || "")
                                        background: Rectangle {
                                            color: pickerRow.highlighted ? root.pickerHoverFill : "transparent"
                                            Rectangle {
                                                objectName: "usageSessionPickerMark"
                                                visible: pickerRow.highlighted
                                                width: 3
                                                height: parent.height
                                                color: theme.foreground
                                            }
                                        }
                                        contentItem: RowLayout {
                                            spacing: 10
                                            Rectangle {
                                                Layout.preferredWidth: 4
                                                Layout.preferredHeight: 18
                                                Layout.alignment: Qt.AlignVCenter
                                                color: root.vendorColor(modelData.provider || "")
                                            }
                                            ColumnLayout {
                                                Layout.fillWidth: true
                                                spacing: 0
                                                Label {
                                                    objectName: "usageSessionPickerName"
                                                    Layout.fillWidth: true
                                                    text: backend.providerLabel(modelData.provider || "")
                                                    color: theme.foreground
                                                    elide: Text.ElideRight
                                                }
                                                Label {
                                                    objectName: "usageSessionPickerModel"
                                                    Layout.fillWidth: true
                                                    text: (modelData.model || "") + "  ·  " + qsTr("%1 calls").arg(Number(modelData.calls || 0))
                                                    color: theme.secondary
                                                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                                    elide: Text.ElideRight
                                                }
                                            }
                                            ColumnLayout {
                                                spacing: 0
                                                Label {
                                                    objectName: "usageSessionPickerAmount"
                                                    Layout.alignment: Qt.AlignRight
                                                    horizontalAlignment: Text.AlignRight
                                                    text: root.sessionAmount(modelData)
                                                    color: theme.foreground
                                                }
                                                Label {
                                                    objectName: "usageSessionPickerTime"
                                                    Layout.alignment: Qt.AlignRight
                                                    horizontalAlignment: Text.AlignRight
                                                    text: Qt.formatDateTime(new Date(Number(modelData.lastMs || 0)), Qt.DefaultLocaleShortDate)
                                                    color: theme.secondary
                                                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }

                        Item {
                            id: yAxis
                            width: Math.round(56 * preferences.textScale / 100)
                            anchors.top: parent.top
                            anchors.bottom: xAxis.top
                            anchors.left: parent.left

                            Label {
                                objectName: "usageAxisTick"
                                anchors.top: parent.top
                                anchors.left: parent.left
                                text: root.formatAxis(root.seriesMax())
                                color: theme.secondary
                                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                            }
                            Label {
                                objectName: "usageAxisTick"
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.left: parent.left
                                text: root.formatAxis(root.seriesMax() / 2)
                                color: theme.secondary
                                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                            }
                            Label {
                                objectName: "usageAxisTick"
                                anchors.bottom: parent.bottom
                                anchors.left: parent.left
                                text: root.formatAxis(0)
                                color: theme.secondary
                                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                            }
                        }

                        Item {
                            id: plotArea
                            anchors.left: yAxis.right
                            anchors.right: parent.right
                            anchors.top: parent.top
                            anchors.bottom: xAxis.top

                            MouseArea {
                                objectName: "usagePlot"
                                anchors.fill: parent
                                hoverEnabled: true
                                property int hoveredBucket: -1
                                cursorShape: root.bucketClickable(hoveredBucket) ? Qt.PointingHandCursor : Qt.ArrowCursor
                                onPositionChanged: {
                                    var i = root.bucketAt(mouseX)
                                    hoveredBucket = i
                                    if (i >= 0)
                                        chart.focusedBucket = i
                                }
                                onExited: {
                                    hoveredBucket = -1
                                    if (!chart.activeFocus)
                                        chart.focusedBucket = -1
                                }
                                onClicked: {
                                    chart.forceActiveFocus()
                                    root.activateBucket(root.bucketAt(mouseX))
                                }
                            }

                            Row {
                                anchors.fill: parent
                                spacing: root.columnGap

                                Repeater {
                                    model: root.series
                                    delegate: Item {
                                        required property var modelData
                                        required property int index
                                        objectName: "usageBar"
                                        width: root.columnWidth()
                                        height: plotArea.height

                                        Column {
                                            anchors.bottom: parent.bottom
                                            width: parent.width
                                            spacing: 0

                                            Repeater {
                                                model: root.bucketParts(modelData)
                                                delegate: Rectangle {
                                                    required property var modelData
                                                    width: parent.width
                                                    height: Math.max(0, plotArea.height * (modelData.value / root.seriesMax()))
                                                    color: root.vendorColor(modelData.provider)
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            Rectangle {
                                anchors.left: parent.left
                                anchors.right: parent.right
                                anchors.bottom: parent.bottom
                                height: 1
                                color: theme.colors.selection || theme.foreground
                            }

                            Rectangle {
                                visible: chart.focusedBucket >= 0 && tipLabel.text !== ""
                                z: 2
                                width: tipLabel.implicitWidth + 16
                                height: tipLabel.implicitHeight + 12
                                radius: Math.min(theme.radius, 2)
                                color: root.chartTipFill
                                border.width: 1
                                border.color: theme.secondary
                                x: {
                                    var count = Math.max(1, root.series.length)
                                    var slot = plotArea.width / count
                                    var left = slot * chart.focusedBucket + slot / 2 - width / 2
                                    return Math.max(0, Math.min(left, Math.max(0, plotArea.width - width)))
                                }
                                y: 0

                                Label {
                                    id: tipLabel
                                    objectName: "usageChartTip"
                                    anchors.fill: parent
                                    anchors.margins: 6
                                    text: root.bucketTip(root.series[chart.focusedBucket])
                                    color: theme.foreground
                                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                    wrapMode: Text.NoWrap
                                }
                            }
                        }

                        Item {
                            id: xAxis
                            height: 18
                            anchors.left: plotArea.left
                            anchors.right: parent.right
                            anchors.bottom: parent.bottom

                            Label {
                                objectName: "usageAxisLabel"
                                anchors.left: parent.left
                                anchors.verticalCenter: parent.verticalCenter
                                visible: root.series.length > 0
                                text: root.series.length > 0 ? root.bucketLabel(root.series[0].startMs) : ""
                                color: theme.secondary
                                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                            }
                            Label {
                                objectName: "usageAxisLabel"
                                anchors.horizontalCenter: parent.horizontalCenter
                                anchors.verticalCenter: parent.verticalCenter
                                visible: root.series.length > 2
                                text: root.series.length > 2 ? root.bucketLabel(root.series[Math.floor(root.series.length / 2)].startMs) : ""
                                color: theme.secondary
                                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                            }
                            Label {
                                objectName: "usageAxisLabel"
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                visible: root.series.length > 1
                                text: root.series.length > 1 ? root.bucketLabel(root.series[root.series.length - 1].startMs) : ""
                                color: theme.secondary
                                font.pixelSize: Math.round(11 * preferences.textScale / 100)
                            }
                        }
                    }
                }
            }

            GridLayout {
                objectName: "usageTotals"
                Layout.fillWidth: true
                columns: root.width >= 760 ? 5 : 2
                columnSpacing: 18
                rowSpacing: 14
                visible: root.metric !== "limits" && root.usageError === ""

                Repeater {
                    model: [
                        { label: qsTr("Processed tokens"), value: root.formatTokens(root.totals.processed) },
                        { label: qsTr("Cached input"), value: root.formatTokens(root.totals.cachedInput) },
                        { label: qsTr("Uncached input"), value: root.formatTokens(root.totals.uncachedInput) },
                        { label: qsTr("Output"), value: root.formatTokens(root.totals.output) },
                        {
                            label: qsTr("Cache savings"),
                            value: root.usage.cacheSavingsUsd == null ? qsTr("unpriced") : root.formatUsd(root.usage.cacheSavingsUsd)
                        }
                    ]
                    delegate: ColumnLayout {
                        required property var modelData
                        Layout.fillWidth: true
                        spacing: 2

                        Label {
                            objectName: "usageTotalLabel"
                            text: modelData.label
                            color: theme.secondary
                            font.pixelSize: Math.round(12 * preferences.textScale / 100)
                            wrapMode: Text.Wrap
                            Layout.fillWidth: true
                        }
                        Label {
                            objectName: "usageTotalValue"
                            text: modelData.value
                            color: theme.foreground
                            font.pixelSize: Math.round(20 * preferences.textScale / 100)
                            font.weight: Font.Medium
                            Layout.fillWidth: true
                        }
                    }
                }
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 10
                visible: root.metric !== "limits" && root.usageError === ""

                Label {
                    objectName: "usageTypeTitle"
                    text: root.metric === "tokens" ? qsTr("By type") : qsTr("Cost by type")
                    color: theme.secondary
                    font.pixelSize: Math.round(13 * preferences.textScale / 100)
                }

                Rectangle {
                    objectName: "usageTypeBar"
                    Layout.fillWidth: true
                    Layout.preferredHeight: 12
                    color: theme.colors.selection || theme.background

                    Row {
                        anchors.fill: parent

                        Repeater {
                            model: root.typeKeys
                            delegate: Rectangle {
                                required property var modelData
                                required property int index
                                objectName: "usageTypeSegment"
                                property string typeKey: modelData.key
                                height: parent.height
                                width: {
                                    var total = root.typeTotal()
                                    return total > 0 ? parent.width * (root.typeValue(modelData.key) / total) : 0
                                }
                                color: root.typeColor(index)
                            }
                        }
                    }
                }

                Flow {
                    Layout.fillWidth: true
                    spacing: 16

                    Repeater {
                        model: root.typeKeys
                        delegate: Row {
                            required property var modelData
                            required property int index
                            spacing: 6

                            Rectangle {
                                width: 8
                                height: 8
                                anchors.verticalCenter: parent.verticalCenter
                                color: root.typeColor(index)
                            }
                            Label {
                                objectName: "usageTypeLabel"
                                text: modelData.label + "  " + root.typeAmount(modelData.key)
                                color: root.ink(root.typeColor(index))
                                font.pixelSize: Math.round(13 * preferences.textScale / 100)
                            }
                        }
                    }
                }
            }

            ColumnLayout {
                objectName: "usageBreakdown"
                Layout.fillWidth: true
                spacing: 8
                visible: root.metric !== "limits" && (root.breakdown.length > 0 || root.series.length > 0)

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    ButtonGroup { id: tableGroup; exclusive: true }

                    Button {
                        id: modelTable
                        FocusRing {}
                        objectName: "breakdownModels"
                        text: qsTr("By model")
                        checkable: true
                        ButtonGroup.group: tableGroup
                        Material.roundedScale: theme.radius
                        onClicked: root.tableMode = "model"
                        Binding {
                            target: modelTable
                            property: "checked"
                            value: root.tableMode === "model"
                        }
                    }
                    Button {
                        id: bucketTable
                        FocusRing {}
                        objectName: "breakdownBuckets"
                        visible: root.series.length > 0
                        text: root.usage.range === "24h" ? qsTr("By hour") : qsTr("By day")
                        checkable: true
                        ButtonGroup.group: tableGroup
                        Material.roundedScale: theme.radius
                        onClicked: root.tableMode = "bucket"
                        Binding {
                            target: bucketTable
                            property: "checked"
                            value: root.tableMode === "bucket"
                        }
                    }
                    Item { Layout.fillWidth: true }
                }

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 12
                    visible: root.tableMode === "model" ? root.breakdown.length > 0 : root.series.length > 0

                    Label {
                        Layout.preferredWidth: Math.round(28 * preferences.textScale / 100)
                        text: "#"
                        color: theme.secondary
                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    }
                    Label {
                        Layout.fillWidth: true
                        text: root.tableMode === "model"
                              ? qsTr("Model")
                              : (root.usage.range === "24h" ? qsTr("Hour") : qsTr("Day"))
                        color: theme.secondary
                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    }
                    Label {
                        Layout.preferredWidth: Math.round(140 * preferences.textScale / 100)
                        horizontalAlignment: Text.AlignRight
                        text: qsTr("Cost")
                        color: theme.secondary
                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    }
                    Label {
                        Layout.preferredWidth: Math.round(52 * preferences.textScale / 100)
                        horizontalAlignment: Text.AlignRight
                        text: qsTr("Share")
                        color: theme.secondary
                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    }
                    Label {
                        Layout.preferredWidth: Math.round(96 * preferences.textScale / 100)
                        horizontalAlignment: Text.AlignRight
                        text: qsTr("Tokens")
                        color: theme.secondary
                        font.pixelSize: Math.round(12 * preferences.textScale / 100)
                    }
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    visible: root.tableMode === "model"

                    Repeater {
                        model: root.modelRows()
                        delegate: RowLayout {
                            required property var modelData
                            required property int index
                            objectName: "usageModelRow"
                            Layout.fillWidth: true
                            spacing: 12

                            Label {
                                Layout.preferredWidth: Math.round(28 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                text: index + 1
                                color: theme.secondary
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 3
                                Label {
                                    Layout.fillWidth: true
                                    text: modelData.model || ""
                                    elide: Text.ElideRight
                                    color: theme.foreground
                                }
                                Label {
                                    Layout.fillWidth: true
                                    text: backend.providerLabel(modelData.provider || "")
                                    color: theme.secondary
                                    font.pixelSize: Math.round(12 * preferences.textScale / 100)
                                    elide: Text.ElideRight
                                }
                                Rectangle {
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: 3
                                    color: theme.colors.selection || theme.background
                                    Rectangle {
                                        objectName: "usageModelBar"
                                        property string providerId: modelData.provider || ""
                                        width: parent.width * root.modelFraction(modelData)
                                        height: parent.height
                                        color: root.vendorColor(modelData.provider || "")
                                    }
                                }
                            }
                            Label {
                                objectName: "usageModelCost"
                                Layout.preferredWidth: Math.round(140 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                horizontalAlignment: Text.AlignRight
                                text: root.modelCostText(modelData)
                                color: theme.foreground
                                elide: Text.ElideRight
                            }
                            Label {
                                Layout.preferredWidth: Math.round(52 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                horizontalAlignment: Text.AlignRight
                                text: root.shareText(root.modelShare(modelData))
                                color: theme.secondary
                            }
                            Label {
                                Layout.preferredWidth: Math.round(96 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                horizontalAlignment: Text.AlignRight
                                text: root.formatTokens(modelData.tokens ? modelData.tokens.processed : 0)
                                color: theme.secondary
                            }
                        }
                    }
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    spacing: 8
                    visible: root.tableMode === "bucket"

                    Repeater {
                        model: root.bucketRows()
                        delegate: RowLayout {
                            id: bucketRow
                            required property var modelData
                            required property int index
                            property real rowValue: Number(modelData.value || 0)
                            objectName: "usageBucketRow"
                            Layout.fillWidth: true
                            spacing: 12

                            Label {
                                Layout.preferredWidth: Math.round(28 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                text: index + 1
                                color: theme.secondary
                            }
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 3
                                Label {
                                    Layout.fillWidth: true
                                    text: modelData.label
                                    color: theme.foreground
                                }
                                Rectangle {
                                    Layout.fillWidth: true
                                    Layout.preferredHeight: 3
                                    color: theme.colors.selection || theme.background
                                    Row {
                                        width: parent.width * root.bucketFraction(modelData)
                                        height: parent.height
                                        Repeater {
                                            model: modelData.parts
                                            delegate: Rectangle {
                                                required property var modelData
                                                objectName: "usageBucketSegment"
                                                property string providerId: modelData.provider || ""
                                                height: parent.height
                                                width: parent.width * (modelData.value / Math.max(0.000001, bucketRow.rowValue))
                                                color: root.vendorColor(modelData.provider || "")
                                            }
                                        }
                                    }
                                }
                            }
                            Label {
                                Layout.preferredWidth: Math.round(140 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                horizontalAlignment: Text.AlignRight
                                color: theme.foreground
                                text: {
                                    if (modelData.unpriced)
                                        return qsTr("unpriced")
                                    var text = root.formatUsd(modelData.cost)
                                    if (modelData.partial)
                                        text += "  ·  " + qsTr("unpriced")
                                    return text
                                }
                            }
                            Label {
                                Layout.preferredWidth: Math.round(52 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                horizontalAlignment: Text.AlignRight
                                color: theme.secondary
                                text: {
                                    if (root.metric === "tokens") {
                                        var processed = Number(root.totals.processed || 0)
                                        return root.shareText(processed > 0 ? modelData.tokens / processed : 0)
                                    }
                                    var total = Number(root.totalCost.usd || 0)
                                    return root.shareText(total > 0 && !modelData.unpriced ? modelData.cost / total : 0)
                                }
                            }
                            Label {
                                Layout.preferredWidth: Math.round(96 * preferences.textScale / 100)
                                Layout.alignment: Qt.AlignTop
                                horizontalAlignment: Text.AlignRight
                                color: theme.secondary
                                text: root.formatTokens(modelData.tokens)
                            }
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
                    color: theme.secondary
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
                                    font.pixelSize: Math.round(18 * preferences.textScale / 100)
                                }
                                Label {
                                    visible: root.limitTierText(modelData) !== ""
                                    text: root.limitTierText(modelData)
                                    color: theme.secondary
                                }
                            }
                            Label {
                                visible: root.limitSourceText(modelData) !== ""
                                text: root.limitSourceText(modelData)
                                color: theme.secondary
                            }
                            Label {
                                visible: root.limitStatusText(modelData) !== ""
                                text: root.limitStatusText(modelData)
                                color: theme.secondary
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
                                            color: theme.secondary
                                            visible: (modelData.window.pace || "") !== ""
                                        }
                                    }
                                    Rectangle {
                                        Layout.fillWidth: true
                                        height: 8
                                        color: theme.colors.selection || theme.background
                                        Rectangle {
                                            width: parent.width * Math.min(1, Number(modelData.window.percent || 0))
                                            height: parent.height
                                            color: Number(modelData.window.percent || 0) >= 0.9
                                                   ? (theme.colors.red || theme.accent)
                                                   : theme.accent
                                        }
                                    }
                                    Label {
                                        objectName: "resetLine"
                                        text: root.resetLine(modelData.window)
                                        color: theme.secondary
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
