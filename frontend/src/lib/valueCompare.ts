/**
 * Senaryodaki beklenen değer (UI'da string) ile ajanın çözdüğü değeri yalnızca vurgulamak için karşılaştırır.
 * Asıl doğrulama ajanda yapılır (paramStatus); bu, alan bazında yeşil/kırmızı göstermek içindir.
 * `enumValues` verilirse beklenen enum adı sayıya çevrilir.
 */
export function looseEqual(expected: unknown, actual: unknown, enumValues?: Record<string, number>): boolean {
  if (typeof actual === 'number') {
    const named = enumValues && typeof expected === 'string' ? enumValues[expected.split('::').pop() ?? expected] : undefined
    const e = named ?? Number(expected)
    if (Number.isNaN(e)) return false
    return Math.abs(e - actual) <= Math.max(1e-6, Math.abs(actual) * 1e-6)
  }
  if (typeof actual === 'boolean') {
    const s = String(expected).trim().toLowerCase()
    return (s === 'true' || s === '1') === actual
  }
  return String(expected ?? '') === String(actual ?? '')
}

/** Ajanın çözdüğü değeri ekranda göstermek için kısa metin. */
export function formatValue(v: unknown): string {
  if (v === undefined) return '—'
  if (typeof v === 'string') return v === '' ? '""' : v
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(7)))
  return JSON.stringify(v)
}

/** Çözülmüş değer ağacında `path` (alan adları / indeksler) boyunca ilerler. */
export function valueAt(root: unknown, path: string[]): unknown {
  let cur = root
  for (const seg of path) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = Array.isArray(cur) ? cur[Number(seg)] : (cur as Record<string, unknown>)[seg]
  }
  return cur
}
