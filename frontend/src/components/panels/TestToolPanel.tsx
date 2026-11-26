import { useMemo } from 'react'
import type { Component, Interface } from '../../api/types'

interface Props {
  projectId: number
  components: Component[]
  interfaces: Interface[]
}

export default function TestToolPanel({ projectId, components, interfaces }: Props) {
  const connectedIds = useMemo(() => {
    const ids = new Set<number>()
    for (const iface of interfaces) {
      ids.add(iface.component_a_id)
      ids.add(iface.component_b_id)
    }
    return ids
  }, [interfaces])

  const createTestTool = () => {
    const url = `/projects/${projectId}/test-tool`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  return (
    <div className="h-full overflow-y-auto bg-surface-raised">
      <div className="p-4 space-y-5">
        <section className="space-y-3">
          <h3 className="text-sm font-semibold text-white">Test Araci</h3>
          <p className="text-xs text-slate-400">
            Test Araci sayfasini ayri sekmede acin ve bilesenleri oradan aktiflestirin.
          </p>
          <div className="rounded-lg border border-surface-border bg-surface p-3 space-y-1.5">
            {components.length === 0 && <p className="text-xs text-slate-500">Projede bilesen yok.</p>}
            {components.length > 0 && (
              <p className="text-xs text-slate-500">
                Toplam {components.length} bilesen, baglantili {components.filter((component) => connectedIds.has(component.id)).length} bilesen.
              </p>
            )}
          </div>
          <button
            onClick={createTestTool}
            disabled={components.length === 0}
            className="px-3 py-2 rounded bg-primary hover:bg-primary-hover disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs"
          >
            Test Araci Yarat
          </button>
        </section>
      </div>
    </div>
  )
}
