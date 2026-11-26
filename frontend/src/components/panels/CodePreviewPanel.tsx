import { useState } from 'react'
import { Download, FileCode } from 'lucide-react'
import type { Component, GeneratedFile } from '../../api/types'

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
  if (name.endsWith('.hpp')) return 'text-blue-400'
  if (name.endsWith('.cpp')) return 'text-green-400'
  if (name.includes('CMake')) return 'text-yellow-400'
  return 'text-slate-400'
}

export default function CodePreviewPanel({ component, files, onDownload }: Props) {
  const [selected, setSelected] = useState<string>(files[0]?.name ?? '')
  const current = files.find((f) => f.name === selected)
  const lines = (current?.content ?? '').split('\n')

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-surface-border flex-shrink-0">
        <div className="min-w-0">
          <p className="text-xs text-slate-500 uppercase tracking-wide">Üretilen Kod</p>
          <h3 className="font-semibold text-white text-sm truncate">{component.name}</h3>
        </div>
        <button
          onClick={onDownload}
          className="flex items-center gap-1.5 text-xs bg-primary hover:bg-primary-hover
                     text-white px-3 py-1.5 rounded-lg transition-colors flex-shrink-0 ml-2"
        >
          <Download size={12} /> ZIP İndir
        </button>
      </div>

      {/* Body: file tree + code viewer */}
      <div className="flex flex-1 overflow-hidden">
        {/* File tree */}
        <div className="w-48 flex-shrink-0 border-r border-surface-border overflow-y-auto py-2">
          {files.length === 0 ? (
            <p className="text-xs text-slate-600 px-3">Dosya bulunamadı.</p>
          ) : (
            files.map((f) => {
              const label = fileLabel(f.name, component.name)
              const isSelected = f.name === selected
              return (
                <button
                  key={f.name}
                  onClick={() => setSelected(f.name)}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-left transition-colors
                    ${isSelected
                      ? 'bg-primary/20 border-r-2 border-primary'
                      : 'hover:bg-surface-border'}`}
                >
                  <FileCode size={12} className={`flex-shrink-0 ${fileColor(label)}`} />
                  <span className={`text-xs font-mono truncate ${isSelected ? 'text-white' : 'text-slate-400'}`}>
                    {label}
                  </span>
                </button>
              )
            })
          )}
        </div>

        {/* Code viewer */}
        <div className="flex-1 overflow-auto bg-surface">
          {current ? (
            <table className="w-full border-collapse text-xs font-mono">
              <tbody>
                {lines.map((line, i) => (
                  <tr key={i} className="hover:bg-surface-raised/50">
                    <td className="select-none text-right pr-4 pl-3 py-0 text-slate-600 w-10 align-top"
                        style={{ minWidth: '2.5rem' }}>
                      {i + 1}
                    </td>
                    <td className="text-slate-200 pr-4 py-0 whitespace-pre align-top">
                      {line || ' '}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="flex items-center justify-center h-full">
              <p className="text-slate-600 text-sm">Dosya seçin</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
