import { useEdges, useNodes } from 'reactflow'

const W = 110, H = 70, PAD = 8

export default function CustomMiniMap() {
  const nodes = useNodes()
  const edges = useEdges()

  if (nodes.length === 0) return null

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    const w = (n.width ?? 140)
    const h = (n.height ?? 40)
    minX = Math.min(minX, n.position.x)
    minY = Math.min(minY, n.position.y)
    maxX = Math.max(maxX, n.position.x + w)
    maxY = Math.max(maxY, n.position.y + h)
  }

  const contentW = Math.max(maxX - minX, 1)
  const contentH = Math.max(maxY - minY, 1)
  const scale = Math.min((W - PAD * 2) / contentW, (H - PAD * 2) / contentH)
  const ox = PAD + ((W - PAD * 2) - contentW * scale) / 2
  const oy = PAD + ((H - PAD * 2) - contentH * scale) / 2
  const sx = (x: number) => ox + (x - minX) * scale
  const sy = (y: number) => oy + (y - minY) * scale

  return (
    <div
      style={{
        position: 'absolute', bottom: 8, right: 8,
        width: W, height: H,
        background: 'rgba(255,255,255,0.92)',
        borderRadius: 10, overflow: 'hidden',
        border: '1px solid #e3e5ea',
        boxShadow: '0 8px 20px -14px rgba(15,17,21,0.35)',
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <svg width={W} height={H}>
        {edges.map((edge) => {
          const src = nodes.find((n) => n.id === edge.source)
          const tgt = nodes.find((n) => n.id === edge.target)
          if (!src || !tgt) return null
          const sw = src.width ?? 140
          const sh = src.height ?? 40
          const tw = tgt.width ?? 140
          const th = tgt.height ?? 40
          return (
            <line
              key={edge.id}
              x1={sx(src.position.x + sw / 2)} y1={sy(src.position.y + sh / 2)}
              x2={sx(tgt.position.x + tw / 2)} y2={sy(tgt.position.y + th / 2)}
              stroke="#8a8fc9" strokeWidth={0.8} opacity={0.65}
            />
          )
        })}
        {nodes.map((n) => {
          const w = n.width ?? 140
          const h = n.height ?? 40
          return (
            <rect
              key={n.id}
              x={sx(n.position.x)} y={sy(n.position.y)}
              width={w * scale} height={h * scale}
              rx={2} fill="#2e2a78" opacity={0.7}
            />
          )
        })}
      </svg>
    </div>
  )
}
