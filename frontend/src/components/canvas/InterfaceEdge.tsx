import { memo } from 'react'
import {
  BaseEdge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
  Position,
  useStore,
} from 'reactflow'
import { AlertTriangle } from 'lucide-react'

export interface InterfaceEdgeData {
  label: string
  /** "v5", "v5 •" ya da "taslak" */
  version?: string
  draft?: boolean
  /** Seçili proje sürümüyle uyuşmazlık açıklaması (boşsa uyumlu) */
  warning?: string
}

function bestEndpoints(
  sPos: { x: number; y: number }, sW: number, sH: number,
  tPos: { x: number; y: number }, tW: number, tH: number,
) {
  const sCX = sPos.x + sW / 2
  const sCY = sPos.y + sH / 2
  const tCX = tPos.x + tW / 2
  const tCY = tPos.y + tH / 2
  const dx = tCX - sCX
  const dy = tCY - sCY

  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx >= 0) {
      return {
        sourceX: sPos.x + sW, sourceY: sCY, sourcePosition: Position.Right,
        targetX: tPos.x,      targetY: tCY, targetPosition: Position.Left,
      }
    }
    return {
      sourceX: sPos.x, sourceY: sCY, sourcePosition: Position.Left,
      targetX: tPos.x + tW, targetY: tCY, targetPosition: Position.Right,
    }
  }
  if (dy >= 0) {
    return {
      sourceX: sCX, sourceY: sPos.y + sH, sourcePosition: Position.Bottom,
      targetX: tCX, targetY: tPos.y,      targetPosition: Position.Top,
    }
  }
  return {
    sourceX: sCX, sourceY: sPos.y,      sourcePosition: Position.Top,
    targetX: tCX, targetY: tPos.y + tH, targetPosition: Position.Bottom,
  }
}

function InterfaceEdge({ id, source, target, data, selected }: EdgeProps<InterfaceEdgeData>) {
  const sourceNode = useStore((s) => s.nodeInternals.get(source))
  const targetNode = useStore((s) => s.nodeInternals.get(target))

  if (!sourceNode || !targetNode) return null

  const sPos = sourceNode.positionAbsolute ?? sourceNode.position
  const tPos = targetNode.positionAbsolute ?? targetNode.position

  const ep = bestEndpoints(
    sPos, sourceNode.width ?? 140, sourceNode.height ?? 50,
    tPos, targetNode.width ?? 140, targetNode.height ?? 50,
  )

  const [edgePath, labelX, labelY] = getBezierPath(ep)

  return (
    <>
      <BaseEdge id={id} path={edgePath} />
      <EdgeLabelRenderer>
        <div
          style={{ transform: `translate(-50%,-50%) translate(${labelX}px,${labelY}px)` }}
          className="absolute pointer-events-all nopan"
        >
          <div
            title={data?.warning || undefined}
            className={`
              flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium select-none transition-colors cursor-pointer
              ${selected
                ? 'bg-brand text-white shadow-[0_6px_16px_-8px_rgba(46,42,120,0.8)]'
                : data?.warning
                ? 'bg-white border border-amber-300 text-ink-soft hover:text-ink'
                : 'bg-white border border-edge text-ink-soft hover:text-ink hover:border-[#c9cdd6]'}
            `}
          >
            {data?.warning && <AlertTriangle size={11} className={selected ? 'text-amber-300' : 'text-amber-500'} />}
            {data?.label}
            {data?.version && (
              <span className={`font-mono text-[10px] ${selected ? 'text-white/70' : data.draft ? 'text-amber-600' : 'text-ink-mute'}`}>
                {data.version}
              </span>
            )}
          </div>
        </div>
      </EdgeLabelRenderer>
    </>
  )
}

export default memo(InterfaceEdge)
