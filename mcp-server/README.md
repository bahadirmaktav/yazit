# yazit-mcp

Yazit'in MCP sunucusu: Claude Code, OpenCode, Claude Desktop, Cursor gibi asistanlar Yazit projelerini
okuyabilir, taslak olarak düzenleyebilir ve Test Tool senaryosu oluşturabilir.

İstemci, oturum açıldığında sunucuyu stdio üzerinden ayrı bir process olarak başlatır. Sunucu Yazit REST
API'sine kullanıcının kişisel erişim token'ıyla bağlanır.

## Geliştirme

```bash
npm install
npm run build      # tsc + esbuild → dist/yazit-mcp.js, dist/yazit-mcp.tgz, dist/yazit-mcp.zip
```

Backend `dist/` içeriğini `/mcp/yazit-mcp.tgz` ve `/mcp/yazit-mcp.zip` olarak sunar (kimlik doğrulamasız;
dizin `YAZIT_MCP_DIST` ile değiştirilebilir). Paket derlenmemişse indirme route'ları 404 döner.

## Kullanım

Ortam değişkenleri: `YAZIT_URL` (API kökü, ör. `https://yazit.local/api`), `YAZIT_TOKEN` (`yzt_...`).

```bash
claude mcp add yazit -e YAZIT_URL=... -e YAZIT_TOKEN=... -- npx -y <YAZIT_URL>/mcp/yazit-mcp.tgz
```

Hazır config'ler Yazit'te "Asistana bağla" sayfasında üretilir.

## Araçlar

| Grup | Araçlar |
|---|---|
| Okuma | `list_projects`, `get_project_overview`, `get_interface`, `get_types`, `preview_component_code`, `list_scenarios`, `validate_interface` |
| Tasarım (EDITOR, taslak) | `create_component`, `create_interface`, `add_service`, `add_message`, `update_message`, `add_parameter`, `update_parameter`, `create_type`, `add_type_field` |
| Test | `create_scenario` |

Silme ve versiyon kaydetme bilinçli olarak yok: asistanın değişiklikleri taslak kalır, versiyonu kullanıcı kaydeder.
`create_scenario` adımları Test Tool'un saklama biçiminde yazar (`frontend/src/pages/TestToolRunnerPage.tsx`
`stepToJson` ile uyumlu tutulmalı) ve enum adlarını sayıya çevirir.
