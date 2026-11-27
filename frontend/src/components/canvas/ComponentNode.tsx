import { memo } from 'react'
import { Handle, NodeProps, Position } from 'reactflow'
import { AlertTriangle, Cpu } from 'lucide-react'

export interface ComponentNodeData {
  label: string
  /** Seçili proje sürümüyle uyuşmayan arayüzlerin açıklamaları */
  warnings?: string[]
}

const hiddenHandle: React.CSSProperties = {
  opacity: 0,
  pointerEvents: 'none',
  width: 1,
  height: 1,
  minWidth: 0,
  minHeight: 0,
  border: 'none',
}

function ComponentNode({ data, selected }: NodeProps<ComponentNodeData>) {
  return (
    <>
      <Handle type="source" position={Position.Right}  style={hiddenHandle} />
      <Handle type="source" position={Position.Bottom} style={hiddenHandle} />
      <Handle type="source" position={Position.Left}   style={hiddenHandle} />
      <Handle type="source" position={Position.Top}    style={hiddenHandle} />
      <Handle type="target" position={Position.Right}  style={hiddenHandle} />
      <Handle type="target" position={Position.Bottom} style={hiddenHandle} />
      <Handle type="target" position={Position.Left}   style={hiddenHandle} />
      <Handle type="target" position={Position.Top}    style={hiddenHandle} />
      <div
        className={`
          relative flex items-center gap-2.5 pl-2 pr-4 py-2 rounded-xl border bg-white min-w-[150px]
          transition-all select-none
          ${selected
            ? 'border-brand-focus ring-4 ring-brand-focus/15 shadow-[0_12px_30px_-14px_rgba(46,42,120,0.55)]'
            : 'border-edge shadow-[0_6px_18px_-12px_rgba(15,17,21,0.35)] hover:border-[#c9cdd6]'}
        `}
      >
        <span className="w-7 h-7 rounded-lg bg-brand/[0.08] text-brand flex items-center justify-center flex-shrink-0">
          <Cpu size={14} />
        </span>
        <span className="font-medium text-ink text-sm">{data.label}</span>
        {data.warnings && data.warnings.length > 0 && (
          <span
            title={data.warnings.join('\n')}
            className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-amber-400 text-white
                       flex items-center justify-center shadow ring-2 ring-white"
          >
            <AlertTriangle size={11} />
          </span>
        )}
      </div>
    </>
  )
}

export default memo(ComponentNode)
