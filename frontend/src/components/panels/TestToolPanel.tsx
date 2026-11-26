import { useMemo } from 'react'
import { ExternalLink, FlaskConical } from 'lucide-react'
import type { Component, Interface } from '../../api/types'
import { btnPrimary } from '../ui/styles'

interface Props {
  projectId: number
  components: Component[]
  interfaces: Interface[]
}

export default function TestToolPanel({ projectId, components, interfaces }: Props) {
  const connectedCount = useMemo(() => {
    const ids = new Set<number>()
    for (const iface of interfaces) {
      ids.add(iface.component_a_id)
      ids.add(iface.component_b_id)
    }
    return components.filter((c) => ids.has(c.id)).length
  }, [components, interfaces])

  const openTestTool = () => {
    window.open(`/projects/${projectId}/test-tool`, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="h-full overflow-y-auto bg-white">
      <div className="p-5 max-w-md">
        <span className="w-11 h-11 rounded-2xl bg-brand/[0.07] text-brand flex items-center justify-center">
          <FlaskConical size={19} />
        </span>
        <h3 className="mt-4 text-base font-semibold text-ink">Test aracı</h3>
        <p className="mt-1 text-sm leading-6 text-ink-soft">
          Test aracı ayrı bir sekmede açılır. Orada test edilecek bileşeni seçip senaryoları
          gerçek bileşen üzerinde koşturabilirsin.
        </p>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="rounded-xl border border-edge bg-canvas/60 px-4 py-3">
            <p className="text-xs text-ink-mute">Bileşen</p>
            <p className="mt-0.5 text-xl font-semibold text-ink">{components.length}</p>
          </div>
          <div className="rounded-xl border border-edge bg-canvas/60 px-4 py-3">
            <p className="text-xs text-ink-mute">Bağlantılı bileşen</p>
            <p className="mt-0.5 text-xl font-semibold text-ink">{connectedCount}</p>
          </div>
        </div>

        <button onClick={openTestTool} disabled={components.length === 0} className={`${btnPrimary} mt-5`}>
          Test aracını aç <ExternalLink size={14} />
        </button>
        {components.length === 0 && (
          <p className="mt-2 text-xs text-ink-mute">Önce projeye en az bir bileşen ekle.</p>
        )}
      </div>
    </div>
  )
}
