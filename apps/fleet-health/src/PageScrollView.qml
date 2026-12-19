import QtQuick
import QtQuick.Controls

// Material draws its scroll bars over the content, so a page keeps its content clear of a bar while that bar shows.
ScrollView {
    readonly property real scrollBarGutter: contentHeight > height - topPadding ? effectiveScrollBarWidth : 0
    readonly property real bottomScrollBarGutter: contentWidth > availableWidth ? effectiveScrollBarHeight : 0

    clip: true
    leftPadding: mirrored ? scrollBarGutter : 0
    rightPadding: mirrored ? 0 : scrollBarGutter
    bottomPadding: bottomScrollBarGutter
}
