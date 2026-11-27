/**
 * Dosya türüne göre renkli ikon (VS Code dosya ikonu temalarına benzer: başlık, kaynak, derleme dosyası ayrı görünür).
 * Hepsi 16×16 inline SVG; harici ikon paketi yok.
 */
import { FileText } from 'lucide-react'

type Badge = { text: string; bg: string; fg?: string }

const BADGES: Record<string, Badge> = {
  hpp: { text: 'H', bg: '#8b5cf6' },
  h: { text: 'H', bg: '#8b5cf6' },
  hh: { text: 'H', bg: '#8b5cf6' },
  cpp: { text: 'C++', bg: '#2563eb' },
  cc: { text: 'C++', bg: '#2563eb' },
  cxx: { text: 'C++', bg: '#2563eb' },
  c: { text: 'C', bg: '#2563eb' },
  py: { text: 'PY', bg: '#3776ab', fg: '#ffd43b' },
  js: { text: 'JS', bg: '#f7df1e', fg: '#1f2330' },
  ts: { text: 'TS', bg: '#3178c6' },
  json: { text: '{}', bg: '#ca8a04' },
  md: { text: 'M', bg: '#0284c7' },
  cs: { text: 'C#', bg: '#7c3aed' },
  java: { text: 'J', bg: '#ea580c' },
  rs: { text: 'RS', bg: '#b45309' },
  go: { text: 'GO', bg: '#0891b2' },
}

function extOf(name: string) {
  const base = name.split('/').pop() ?? name
  const i = base.lastIndexOf('.')
  return i > 0 ? base.slice(i + 1).toLowerCase() : ''
}

/** CMake dosyası: üç renkli üçgen (derleme betiği). */
function BuildIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="flex-shrink-0">
      <path d="M8 1.5 14.5 14H1.5Z" fill="#064f8c" />
      <path d="M8 1.5 9.6 14H1.5Z" fill="#e11d48" />
      <path d="M8 1.5 4.2 10.8 1.5 14Z" fill="#16a34a" />
    </svg>
  )
}

export default function FileIcon({ name, size = 16 }: { name: string; size?: number }) {
  const base = (name.split('/').pop() ?? name).toLowerCase()
  if (base === 'cmakelists.txt' || base.endsWith('.cmake')) return <BuildIcon size={size} />
  const badge = BADGES[extOf(name)]
  if (!badge) return <FileText size={size - 2} className="flex-shrink-0 text-ink-mute" />
  const fontSize = badge.text.length >= 3 ? 6.4 : badge.text.length === 2 ? 7.5 : 9.5
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="flex-shrink-0">
      <rect x="1" y="1" width="14" height="14" rx="3" fill={badge.bg} />
      <text
        x="8" y="8.4" textAnchor="middle" dominantBaseline="middle"
        fontSize={fontSize} fontWeight="700" fill={badge.fg ?? '#ffffff'}
        fontFamily="Geist, ui-sans-serif, system-ui, sans-serif" letterSpacing={badge.text.length >= 3 ? -0.3 : 0}
      >
        {badge.text}
      </text>
    </svg>
  )
}

/** Dosyanın türü (araç ipucu için). */
export function fileKind(name: string): string {
  const base = (name.split('/').pop() ?? name).toLowerCase()
  if (base === 'cmakelists.txt' || base.endsWith('.cmake')) return 'CMake derleme dosyası'
  const ext = extOf(name)
  if (['hpp', 'h', 'hh'].includes(ext)) return 'C++ başlık dosyası'
  if (['cpp', 'cc', 'cxx'].includes(ext)) return 'C++ kaynak dosyası'
  return ext ? `.${ext} dosyası` : 'Dosya'
}
