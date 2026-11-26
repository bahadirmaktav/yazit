import { memo } from 'react'
import { Handle, NodeProps, Position } from 'reactflow'
import { Cpu } from 'lucide-react'

export interface ComponentNodeData {
  label: string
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
          px-4 py-3 rounded-xl border-2 bg-surface-raised min-w-[140px] text-center
          transition-colors select-none
          ${selected
            ? 'border-primary shadow-lg shadow-primary/20'
            : 'border-surface-border hover:border-slate-500'}
        `}
      >
        <div className="flex items-center justify-center gap-2">
          <Cpu size={14} className="text-primary flex-shrink-0" />
          <span className="font-medium text-white text-sm">{data.label}</span>
        </div>
      </div>
    </>
  )
}

export default memo(ComponentNode)
