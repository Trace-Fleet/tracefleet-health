import QtQuick
import QtQuick.Controls

// Material draws its scroll bars over the content, so a page keeps its content clear of a bar while that bar shows.
// Each bar narrows the other axis, and a page may size its content from availableWidth, so the gutters are settled
// after the change that moved them: as bindings, or set synchronously, they loop. Showing one bar only adds overflow
// to the other, so they settle in two passes.
ScrollView {
    property real scrollBarGutter: 0
    property real bottomScrollBarGutter: 0

    function fitGutters() {
        const side = contentHeight > height - topPadding - bottomScrollBarGutter ? effectiveScrollBarWidth : 0
        if (side !== scrollBarGutter)
            scrollBarGutter = side
        const bottom = contentWidth > width - leftPadding - rightPadding ? effectiveScrollBarHeight : 0
        if (bottom !== bottomScrollBarGutter)
            bottomScrollBarGutter = bottom
    }

    clip: true
    leftPadding: mirrored ? scrollBarGutter : 0
    rightPadding: mirrored ? 0 : scrollBarGutter
    bottomPadding: bottomScrollBarGutter

    onWidthChanged: Qt.callLater(fitGutters)
    onHeightChanged: Qt.callLater(fitGutters)
    onContentWidthChanged: Qt.callLater(fitGutters)
    onContentHeightChanged: Qt.callLater(fitGutters)
    onEffectiveScrollBarWidthChanged: Qt.callLater(fitGutters)
    onEffectiveScrollBarHeightChanged: Qt.callLater(fitGutters)
    onMirroredChanged: Qt.callLater(fitGutters)
    Component.onCompleted: fitGutters()
}
