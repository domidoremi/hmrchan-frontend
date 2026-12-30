interface CropBox {
  x: number
  y: number
  size: number
}

interface Edge {
  x: number
  y: number
  reach: number
  limit: number
}

export function createCropBounds(
  { width, height }: { width: number; height: number },
  offset: { x: number; y: number },
  zoom: number,
  rotation: number,
  shape: 'circle' | 'square'
) {
  const angle = (rotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const reach = shape === 'circle' ? 1 : Math.abs(cos) + Math.abs(sin)
  const centerX = width / 2
  const centerY = height / 2

  // The viewport and photo share a center. For each outward normal, the crop
  // center's projection plus the projected radius must stay inside the edge.
  const axes = [
    { x: 1, y: 0, reach: 1, limit: centerX + offset.x },
    { x: 0, y: 1, reach: 1, limit: centerY + offset.y },
    { x: cos, y: sin, reach, limit: centerX * zoom },
    { x: -sin, y: cos, reach, limit: centerY * zoom },
  ]
  const edges = axes.flatMap((axis) => [axis, { ...axis, x: -axis.x, y: -axis.y }])
  const maxRadius = Math.min(...axes.map((axis) => axis.limit / axis.reach))

  // Clip a line of possible centers to the edges. A fixed radius slides along
  // an edge. During a corner resize the radius grows with the distance instead.
  function clipLine(
    x: number,
    y: number,
    dx: number,
    dy: number,
    distance: number,
    slide?: { edge: Edge; radius: number }
  ) {
    for (const edge of edges) {
      if (edge === slide?.edge) break
      const slope = dx * edge.x + dy * edge.y + (slide ? 0 : edge.reach)
      if (Math.abs(slope) < 1e-10) continue
      const room = edge.limit - x * edge.x - y * edge.y - (slide?.radius ?? 0) * edge.reach
      const bound = room / slope
      distance = slope > 0 ? Math.min(distance, bound) : Math.max(distance, bound)
    }
    return distance
  }

  function place(box: CropBox): CropBox {
    const radius = Math.min(maxRadius, box.size / 2)
    const targetX = box.x + box.size / 2 - centerX
    const targetY = box.y + box.size / 2 - centerY
    let x = targetX
    let y = targetY
    for (const edge of edges) {
      const limit = Math.max(0, edge.limit - radius * edge.reach)
      if (x * edge.x + y * edge.y <= limit) continue
      // The nearest valid point now lies on this edge, between its intersections
      // with the constraints already applied.
      const startX = limit * edge.x
      const startY = limit * edge.y
      const along = clipLine(startX, startY, -edge.y, edge.x, targetY * edge.x - targetX * edge.y, {
        edge,
        radius,
      })
      x = startX - edge.y * along
      y = startY + edge.x * along
    }
    return { x: centerX + x - radius, y: centerY + y - radius, size: 2 * radius }
  }

  function resize(box: CropBox, size: number, west: boolean, north: boolean): CropBox {
    const anchorX = west ? box.x + box.size : box.x
    const anchorY = north ? box.y + box.size : box.y
    const radius = clipLine(
      anchorX - centerX,
      anchorY - centerY,
      west ? -1 : 1,
      north ? -1 : 1,
      size / 2
    )
    return {
      x: west ? anchorX - 2 * radius : anchorX,
      y: north ? anchorY - 2 * radius : anchorY,
      size: 2 * radius,
    }
  }

  function position({ x, y, size }: CropBox) {
    const spanX = zoom * (width * Math.abs(cos) + height * Math.abs(sin))
    const spanY = zoom * (width * Math.abs(sin) + height * Math.abs(cos))
    return {
      x: Math.round(((x - centerX + spanX / 2) / spanX) * 100),
      y: Math.round(((y - centerY + spanY / 2) / spanY) * 100),
      size: Math.round((size / (zoom * Math.min(width, height))) * 100),
    }
  }

  return { place, resize, position }
}
