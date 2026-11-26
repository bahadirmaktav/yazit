import { useState } from 'react'
import { Download, FileCode } from 'lucide-react'
import type { Component, GeneratedFile } from '../../api/types'
import { btnPrimary, sectionLabel } from '../ui/styles'

interface Props {
  component: Component
  files: GeneratedFile[]
  onDownload: () => void
}

function fileLabel(fullPath: string, componentName: string): string {
  const prefix = `${componentName}/`
  return fullPath.startsWith(prefix) ? fullPath.slice(prefix.length) : fullPath
}

function fileColor(name: string): string {
  if (name.endsWith('.hpp') || name.endsWith('.h')) return 'text-sky-600'
  if (name.endsWith('.cpp') || name.endsWith('.cc')) return 'text-emerald-600'
  if (name.includes('CMake')) return 'text-amber-600'
  return 'text-ink-mute'
}

export default function CodePreviewPanel({ component, files, onDownload }: Props) {
  const [selected, setSelected] = useState<string>(files[0]?.name ?? '')
  const current = files.find((f) => f.name === selected)
  const lines = (current?.content ?? '').split('\n')

  return (
    <div className="flex flex-col h-full overflow-hidden bg-white">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-edge flex-shrink-0">
        <div className="min-w-0">
          <p className={sectionLabel}>Üretilen kod</p>
          <h3 className="mt-0.5 font-semibold text-ink text-sm truncate">
            {component.name}
            <span className="ml-2 font-normal text-ink-mute">{files.length} dosya</span>
          </h3>
        </div>
        <button onClick={onDownload} className={`${btnPrimary} h-8 px-3 text-xs flex-shrink-0`}>
          <Download size={13} /> ZIP indir
        </button>
      </div>

      {/* Body: file tree + code viewer */}
      <div className="flex flex-1 overflow-hidden">
        {/* File tree */}
        <div className="w-52 flex-shrink-0 border-r border-edge bg-canvas/60 overflow-y-auto p-2 space-y-0.5">
          {files.length === 0 ? (
            <p className="text-xs text-ink-mute px-2 py-1">Dosya bulunamadı.</p>
          ) : (
            files.map((f) => {
              const label = fileLabel(f.name, component.name)
              const isSelected = f.name === selected
              return (
                <button
                  key={f.name}
                  onClick={() => setSelected(f.name)}
                  title={label}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors
                    ${isSelected
                      ? 'bg-white border border-edge shadow-sm'
                      : 'border border-transparent hover:bg-white/70'}`}
                >
                  <FileCode size={13} className={`flex-shrink-0 ${fileColor(label)}`} />
                  <span className={`text-xs font-mono truncate ${isSelected ? 'text-ink font-medium' : 'text-ink-soft'}`}>
                    {label}
                  </span>
                </button>
              )
            })
          )}
        </div>

        {/* Code viewer */}
        <div className="flex-1 overflow-auto bg-white">
          {current ? (
            <table className="w-full border-collapse text-[12.5px] leading-[1.6] font-mono">
              <tbody>
                {lines.map((line, i) => (
                  <tr key={i} className="hover:bg-brand-focus/[0.04]">
                    <td
                      className="select-none text-right pr-4 pl-3 text-[#b4b8c2] w-10 align-top"
                      style={{ minWidth: '2.75rem' }}
                    >
                      {i + 1}
                    </td>
                    <td className="text-[#1f2330] pr-4 whitespace-pre align-top">
                      {line || ' '}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="flex items-center justify-center h-full">
              <p className="text-ink-mute text-sm">Soldan bir dosya seç.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
