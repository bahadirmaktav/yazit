/**
 * "Asistana bağla" sayfasındaki hazır kurulum metinleri.
 * Paket backend'den sunulur (`/mcp/yazit-mcp.tgz`); istemci oturum açılınca npx ile indirip başlatır.
 * İstemci config biçimleri değişirse yalnızca burayı güncelle.
 */

export type McpClient = 'claude-code' | 'opencode' | 'claude-desktop' | 'cursor'
export type McpOs = 'windows' | 'unix'
export type McpInstall = 'npx' | 'zip'

export const MCP_CLIENTS: { id: McpClient; label: string; where: string }[] = [
  { id: 'claude-code', label: 'Claude Code', where: 'Terminalde çalıştır' },
  { id: 'opencode', label: 'OpenCode', where: '~/.config/opencode/opencode.json (ya da proje kökündeki opencode.json)' },
  { id: 'claude-desktop', label: 'Claude Desktop', where: 'Ayarlar → Geliştirici → Config\'i düzenle (claude_desktop_config.json)' },
  { id: 'cursor', label: 'Cursor', where: '~/.cursor/mcp.json' },
]

export interface McpSetup {
  apiUrl: string
  token: string
  os: McpOs
  install: McpInstall
  /** install=zip: açılan klasördeki yazit-mcp.js'nin tam yolu */
  zipPath: string
}

export const apiBaseUrl = () => `${window.location.origin}/api`
export const packageUrl = (ext: 'tgz' | 'zip') => `${apiBaseUrl()}/mcp/yazit-mcp.${ext}`
export const defaultZipPath = (os: McpOs) => (os === 'windows' ? 'C:\\Tools\\yazit-mcp\\yazit-mcp.js' : '~/yazit-mcp/yazit-mcp.js')
export const detectOs = (): McpOs => (/windows/i.test(navigator.userAgent) ? 'windows' : 'unix')

/** Çalıştırılacak komut + argümanlar. Windows'ta npx bir .cmd olduğundan `cmd /c` ile sarılır. */
function launch(s: McpSetup): string[] {
  if (s.install === 'zip') return ['node', s.zipPath.trim() || defaultZipPath(s.os)]
  const npx = ['npx', '-y', packageUrl('tgz')]
  return s.os === 'windows' ? ['cmd', '/c', ...npx] : npx
}

const shellQuote = (v: string) => (/^[\w@%+=:,./\\-]+$/.test(v) ? v : `"${v.replace(/(["\\$`])/g, '\\$1')}"`)

export function setupSnippet(client: McpClient, s: McpSetup): { text: string; filename?: string } {
  const env = { YAZIT_URL: s.apiUrl, YAZIT_TOKEN: s.token }
  const [command, ...args] = launch(s)

  if (client === 'claude-code') {
    const parts = [
      'claude', 'mcp', 'add', 'yazit', '--scope', 'user',
      '-e', `YAZIT_URL=${env.YAZIT_URL}`, '-e', `YAZIT_TOKEN=${env.YAZIT_TOKEN}`,
      '--', command, ...args,
    ]
    return { text: parts.map(shellQuote).join(' ') }
  }

  if (client === 'opencode') {
    const cfg = {
      $schema: 'https://opencode.ai/config.json',
      mcp: { yazit: { type: 'local', command: [command, ...args], enabled: true, environment: env } },
    }
    return { text: JSON.stringify(cfg, null, 2), filename: 'opencode.json' }
  }

  const cfg = { mcpServers: { yazit: { command, args, env } } }
  return { text: JSON.stringify(cfg, null, 2), filename: client === 'cursor' ? 'mcp.json' : 'claude_desktop_config.json' }
}
