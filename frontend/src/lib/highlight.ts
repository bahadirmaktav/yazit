/**
 * Kod önizlemesi için sözdizimi renklendirme (highlight.js çekirdeği + yalnızca gereken diller).
 * Çıktı satır satır bölünür; satırı aşan span'lar (çok satırlı yorumlar) her satırda kapatılıp yeniden açılır.
 */
import hljs from 'highlight.js/lib/core'
import cpp from 'highlight.js/lib/languages/cpp'
import cmake from 'highlight.js/lib/languages/cmake'

hljs.registerLanguage('cpp', cpp)
hljs.registerLanguage('cmake', cmake)

function languageOf(fileName: string): string | null {
  const base = (fileName.split('/').pop() ?? fileName).toLowerCase()
  if (base === 'cmakelists.txt' || base.endsWith('.cmake')) return 'cmake'
  if (/\.(hpp|h|hh|hxx|cpp|cc|cxx|c)$/.test(base)) return 'cpp'
  return null
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function splitLines(html: string): string[] {
  const lines: string[] = []
  const open: string[] = []
  let cur = ''
  for (const m of html.matchAll(/<span[^>]*>|<\/span>|\n|[^<\n]+/g)) {
    const tok = m[0]
    if (tok === '\n') {
      lines.push(cur + '</span>'.repeat(open.length))
      cur = open.join('')
    } else {
      if (tok.startsWith('<span')) open.push(tok)
      else if (tok === '</span>') open.pop()
      cur += tok
    }
  }
  lines.push(cur)
  return lines
}

/** Dosyanın satırlarını renklendirilmiş HTML olarak döndürür (dil bilinmiyorsa yalnızca kaçışlı metin). */
export function highlightLines(fileName: string, code: string): string[] {
  const lang = languageOf(fileName)
  const html = lang ? hljs.highlight(code, { language: lang, ignoreIllegals: true }).value : escapeHtml(code)
  return splitLines(html)
}
