import QtQuick
import qs.Commons
import "Model.js" as Model

Canvas {
  id: root

  property var spark: null
  property color lineColor
  property color bandColor

  function css(c) {
    return "rgba(" + Math.round(c.r * 255) + "," + Math.round(c.g * 255) + "," + Math.round(c.b * 255) + "," + c.a + ")"
  }

  onSparkChanged: requestPaint()
  onLineColorChanged: requestPaint()
  onBandColorChanged: requestPaint()
  onWidthChanged: requestPaint()
  onHeightChanged: requestPaint()

  onPaint: {
    var ctx = getContext("2d")
    ctx.reset()
    var geometry = root.spark ? Model.sparkGeometry(root.spark, width, height, Style.space(4)) : null
    if (!geometry) return
    if (geometry.band) {
      ctx.fillStyle = css(root.bandColor)
      ctx.fillRect(0, geometry.band.top, width, Math.max(1, geometry.band.bottom - geometry.band.top))
    }
    ctx.strokeStyle = css(root.lineColor)
    ctx.fillStyle = css(root.lineColor)
    ctx.lineWidth = Style.spaceReal(2)
    ctx.lineJoin = "round"
    ctx.lineCap = "round"
    for (var i = 0; i < geometry.lines.length; i++) {
      var line = geometry.lines[i]
      if (line.length === 1) {
        ctx.beginPath()
        ctx.arc(line[0].x, line[0].y, Style.spaceReal(2), 0, 2 * Math.PI)
        ctx.fill()
        continue
      }
      ctx.beginPath()
      ctx.moveTo(line[0].x, line[0].y)
      for (var j = 1; j < line.length; j++) ctx.lineTo(line[j].x, line[j].y)
      ctx.stroke()
    }
  }
}
