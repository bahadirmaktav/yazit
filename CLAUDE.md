# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Vision & Scope

**Yazit** (eski adıyla IDL Studio) — kullanıcıların bileşenler arası haberleşme arayüzlerini web UI üzerinden tanımladığı, buradan C++17 kodu ürettiği ve üretilen bileşenleri test aracıyla doğruladığı bir araç.

**Temel fikir:** Kullanıcı web arayüzünde "Component A, Component B'ye şu mesajları gönderir" şeklinde arayüzleri tanımlar. Sistem her bileşen için:
- Mesaj gönderme metodlarını içeren somut C++ sınıfı (`{CompA}_{CompB}_{Service}`)
- Gelen mesajlar için pure virtual handler interface'i (`I{CompA}_{CompB}_{Service}Receiver`)
- CMake projesi ve örnek kullanım kodu üretir.

**v1 Kapsam kararları:**
- Yalnızca TCP; port/server-client rolü kullanıcının kod seviyesinde kararı (IDL modelde yok)
- Binary serialization, big-endian, C++17
- Kod üretimi bileşen bazlı (her bileşen için ayrı ZIP)
- Mesaj parametreleri: primitifler inline fonksiyon argümanı, user-defined tipler const ref; parametreler `list` (`std::vector`) veya sabit boyutlu `array` (`std::array`) olabilir
- Kullanıcı tanımlı tipler (struct, enum, bitfield) proje genelinde `Types.hpp`'de üretilir

**Parçalar:**

1. **`comm-lib/`** — C++17 kütüphane: header-only `yazit-channel` (`yazit::IChannel`) + static `yazit-comm` (TCP transport)
2. **`backend/`** — FastAPI (Python) REST API + SQLite database + Jinja2-based C++ code generator
3. **`frontend/`** — React + TypeScript SPA (Vite) with a React Flow canvas for visual interface definition, plus the Test Tool runner page
4. **`test-agent/`** — Node.js yerel WebSocket servisi (`ws://127.0.0.1:8787`); test senaryolarını TCP üzerinden koşturur, backend'den bağımsızdır
5. **`example/`** — üretilmiş kodu `yazit-comm` ile linkleyen örnek C++ uygulaması (`controller_app`) + örnek test senaryosu
6. **`mcp-server/`** — TypeScript MCP sunucusu (stdio): asistanlar (Claude Code, OpenCode, Cursor …) REST API'yi kişisel erişim token'ıyla kullanır; tek dosyaya derlenir, backend `/mcp/` altından sunar
7. **`demo/autonomous-robot/`** — API üzerinden örnek proje kuran `seed.py` (senaryo dosyasını DB'deki gerçek mesaj ID'leriyle üretir) + Test Tool için sahte Robot (`mock_robot.py`); ayrıntılar klasördeki README'de

## Commands

Windows'ta Python için `py` kullan (`python` değil).

### Backend
```bash
cd backend
py -m pip install -r requirements.txt
py -m uvicorn app.main:app --reload               # dev server on :8000 (GET /health)
py -m scripts.create_user <username> <password>   # add a user (--sample: örnek projeyi de kur)
py -m pip install -r requirements-dev.txt && py -m pytest   # API / versiyonlama / codegen testleri (geçici DB)
py -m scripts.export_sample_code <out_dir>        # örnek projenin üretilmiş kodunu diske yazar (CI C++ derlemesi)
```
DB yolu `YAZIT_DATABASE_URL` ile değişir (varsayılan `sqlite:///./idl.db`); testler ve export betiği geçici DB kullanır.
CI (`.github/workflows/ci.yml`): frontend/MCP build, test-agent sözdizimi, pytest, üretilen C++'ın Linux + Windows'ta derlenmesi. Release: Actions → **Release** → Run workflow (yalnızca `main`). Sürümleri (frontend / mcp-server / test-agent `package.json`, `backend/app/main.py`), CHANGELOG bölümünü ve tag/release'in olmadığını kontrol eder, CI'ı `workflow_call` ile yeniden koşar, MCP paketini derler ve CHANGELOG'dan **taslak** release açar (`--target` commit'i; tag yok). Taslak GitHub'dan elle yayınlanınca `v<sürüm>` tag'i oluşur. Yeni sürüm için önce bu dört sürümü ve CHANGELOG'u güncelle.
`create_user`'ı `py scripts/create_user.py` şeklinde çalıştırma — `app` paketi import edilemez (`ModuleNotFoundError`). `-m` ile çalıştırınca `backend/` sys.path'e girer.

### Frontend
```bash
cd frontend
npm install
npm run dev      # dev server on :5173 (proxies /api → :8000)
npm run build    # tsc + vite build — otomatik test yok, TS hatalarını bununla yakala
```

### Test agent
```bash
cd test-agent
npm install
npm start        # ws://127.0.0.1:8787  (TEST_AGENT_HOST / TEST_AGENT_PORT ile değiştirilebilir)
```
Ajan tarayıcı bağlantılarını yalnızca `localhost` / `127.0.0.1` kökeninden kabul eder (başka siteler ajana TCP açtırmasın); Yazit başka adresteyse `TEST_AGENT_ORIGINS=https://...` (virgülle, `*` = hepsi). `Origin` göndermeyen istemciler kabul edilir.

### MCP sunucusu
```bash
cd mcp-server
npm install
npm run build    # tsc + esbuild → dist/yazit-mcp.js + yazit-mcp.tgz + yazit-mcp.zip (backend bunları /mcp/ altından sunar)
```
Ortam: `YAZIT_URL` (API kökü, ör. `http://localhost:5173/api`), `YAZIT_TOKEN` (`yzt_...`). Kurulum metinleri UI'da `/assistant` sayfasında üretilir (`frontend/src/lib/mcpConfig.ts`).

### comm-lib (CMake)
```bash
cmake -B build comm-lib/
cmake --build build/
```
Windows'ta `ws2_32` linklenir. Başka harici bağımlılık yok.

### example (end-to-end derleme testi)
Windows'ta CMake komutlarını **PowerShell** ile çalıştır (Bash/MSYS2 PATH sorunu yaşanır):
```powershell
Set-Location "example"
New-Item -ItemType Directory -Force -Path "build" | Out-Null
Set-Location "build"
cmake -G "Ninja" ..
cmake --build . --target all
```
Yalnızca `controller_app` üretilir (TCP server). Karşı taraf (Robot) gerçek bir uygulama değil, Test Tool ile simüle edilir: `example/test-scenarios/controller-motion.idltest.json` senaryosu Test Tool'dan import edilip koşturulur.

`example/generated/` içeriği `example/scripts/setup_example.py` ile yeniden üretilir (`requests` gerekir; backend çalışıyor olmalı). Script `RobotControl` projesini DB'de silip baştan kurar. Dikkat: mesaj ID'leri DB'ye göre değişir (mevcut dosyalar ve `controller-motion.idltest.json` ID 1–8 kullanır) ve script dosyaları `example/` köküne yazar.

## Architecture

### Data Model (backend)
```
Project → Component
Project → Interface (component_a ↔ component_b)
               └── Service (name only)
                     └── Message (direction: A_TO_B | B_TO_A, order)
                           └── Parameter (name, type_name, order, collection_kind?, array_size?)
Project → CustomType (STRUCT | ENUM | BITFIELD, base_type) → TypeField
Project → TestScenario (kind: SYSTEM | COMPONENT, component_id?, name, steps JSON)
Component → ComponentScenarioEntry (scenario_id, order)   ← bileşen kartındaki senaryo listesi
Interface → InterfaceVersion (number, contract JSON, contract_hash, note)
Project → ProjectRelease (name, note) → ProjectReleaseEntry (interface_id → interface_version_id)
User ↔ Project  (ProjectMembership: role VIEWER | EDITOR | OWNER)
```
- `A_TO_B` her zaman component_a gönderir, component_b alır — modelde server/client rolü yok.
- `collection_kind`: `null` (skalar) | `"list"` | `"array"` (`array_size` zorunlu). Hem `Parameter` hem `TypeField` için geçerli.
- `TypeField`: STRUCT için `type_name` + opsiyonel `default_value` (C++ literal), ENUM için `int_value`, BITFIELD için `bit_width` (1–64).
- ENUM/BITFIELD'ın wire tipi `base_type` (default `uint8`).
- Primitif tip adları: `uint8..uint64`, `int8..int64`, `float`, `double`, `bool`, `string`.
- Kullanıcı yalnızca `ProjectMembership` kaydı olan projeleri görür; diğerleri 404 döner. Yetkiler için aşağıdaki "Proje yetkileri".
- `TestScenario.steps` backend için opak JSON'dur (biçimi Test Tool belirler). COMPONENT senaryosu oluşturulunca sahibine `ComponentScenarioEntry` otomatik açılır ve yalnızca sahibinin kartına bağlanabilir; SYSTEM senaryosu birden çok karta bağlanabilir. Entry silmek senaryoyu silmez. Bileşen silinince kendi senaryoları ve girişleri, sistem senaryosu silinince girişleri cascade ile silinir.

### API Layout
Tüm route'lar JWT Bearer token gerektirir (`/auth/login`, `/auth/register`, `/auth/config` ve `/health` hariç). URL yapısı (koleksiyon route'ları trailing slash'lı, ör. `POST /projects/`):
```
/auth/...
POST /auth/register                            ← {username, password} → {access_token}; 409 ad alınmış (büyük/küçük harf duyarsız), 403 kayıt kapalı.
                                                 Yeni kullanıcıya `app/samples/autonomous_robot.py` örnek projeyi kurar (tüm tip/parametre türleri, versiyon geçmişi,
                                                 4 proje sürümü, Control'da taslak, bileşen + sistem senaryoları; ~25 mesaj ID'si harcar)
GET /auth/config                               ← {registration_enabled} (YAZIT_ALLOW_REGISTRATION=0 kapatır; giriş sayfası kayıt bağlantısını buna göre gösterir)
/auth/tokens/{id}                              ← kişisel erişim token'ları: GET liste, POST {name, read_only} (düz `token` yalnızca bu cevapta), DELETE iptal; yalnızca oturum JWT'siyle
GET /users/?q=                                 ← üye seçici için aktif kullanıcı adı önerileri [{id, username}]
/projects/{id}/members/{user_id}               ← GET liste (tüm üyeler); POST {user_id, role}, PATCH {role}, DELETE yalnızca OWNER
/projects/{id}/components/{id}
/projects/{id}/interfaces/{id}/services/{id}/messages/{id}/parameters/{id}
/projects/{id}/types/{id}/fields/{id}
GET /projects/{id}/components/{id}/generate   ← ZIP blob
GET /projects/{id}/components/{id}/preview    ← {"files": ...} JSON (UI'daki kod önizleme)
PUT .../services/{id}/messages/order          ← {"ids": [...]} servisteki mesaj sırası (UI sürükle-bırak)
/projects/{id}/scenarios/{id}                  ← test senaryoları (?kind=SYSTEM|COMPONENT)
/projects/{id}/components/{id}/scenario-entries/{id}   ← POST {scenario_id}: senaryoyu karta bağla (COMPONENT ise yalnızca sahibine);
                                                 DELETE: yalnızca bağlantıyı kaldırır, senaryo kalır
PUT .../scenario-entries/order                 ← {"ids": [...]} kart sırası
/projects/{id}/interfaces/{id}/versions/       ← GET liste, POST {number?, note?} taslağı dondur (409 değişiklik yok, 422 hata / küçük numara)
GET .../versions/live                          ← güncel sözleşme (snapshot biçiminde; MCP kullanır)
GET .../versions/draft                         ← {has_changes, suggested_number, changes, issues, affected_interfaces}
GET .../versions/discard                       ← geri alma önizlemesi {version, changes, restored_types, affected_interfaces} (409 versiyon yok)
POST .../versions/discard                      ← taslağı at, güncel hali son versiyona döndür (409 değişiklik yok)
GET .../versions/compare?from_id=&to_id=       ← fark listesi (from yoksa boş sözleşme, to yoksa güncel hal)
GET .../versions/{id}                          ← snapshot (contract dahil)
/projects/{id}/releases/{id}                   ← proje sürümleri; POST her arayüzün en güncel versiyonuyla başlar
GET /mcp/info, /mcp/yazit-mcp.tgz|zip           ← MCP paketi (kimlik doğrulamasız; dizin YAZIT_MCP_DIST, varsayılan mcp-server/dist)
PUT .../releases/{id}/entries                  ← {"entries": [{interface_id, interface_version_id | null}]} (null → sürümden çıkar)
```
Güncellemeler `PATCH` ile yapılır. `POST /projects/` opsiyonel `members: [{user_id, role}]` alır; `ProjectOut.my_role` isteği yapanın rolüdür.

`Base.metadata.create_all()` startup'ta çalışır — migration aracı yok. Yeni tablo oluşturulur ama mevcut tabloya kolon eklenmez/silinmez; basit yeni kolonlar `app/main.py`'deki `_add_missing_columns()` listesine eklenirse startup'ta `ALTER TABLE` ile tamamlanır (ör. `messages.order`, `project_memberships.role` — eski üyelikler `OWNER` olur). Schema değişikliğinde ya `backend/idl.db` silinir (tüm veri gider) ya da eksik kolonlar elle `ALTER TABLE ... ADD COLUMN` ile eklenir. `backend/scripts/migrate_*.py` eski tek seferlik örneklerdir.

### Versiyonlama (`backend/app/versioning/`)

- Arayüz düzenlemeleri (UI'nin otomatik kayıtları dahil) **taslaktır**; versiyon yalnızca "Versiyonu kaydet" ile (`POST .../versions/`) oluşur. Versiyon düz tam sayıdır (v1, v2…); önerilen numara son + 1, kullanıcı daha büyüğünü seçip numara atlayabilir.
- `contract.build_contract()` arayüzün sözleşmesini üretir: bileşen adları, servisler, mesajlar (ID dahil), parametreler ve arayüzün **dolaylı kullandığı custom type'ların tam tanımları**. `contract_hash` bunun kanonik JSON'unun sha256'sıdır. Ortak bir tip değişince onu kullanan her arayüz taslak durumuna düşer (`affected_interfaces`). Sözleşmedeki tipler **ada göre** sıralıdır (DB ID'sine bağlı değil; startup'ta `_normalize_version_contracts()` eski snapshot'ları bu sıraya çevirip hash'i yeniden hesaplar).
- **Taslağı geri alma** (`service.restore_interface`, UI'da "Geri al"): arayüzün servis/mesaj/parametreleri snapshot'tan baştan yazılır, mesajlar **aynı ID'leriyle** geri gelir; snapshot'taki tipler projede adlarıyla eşlenip tanımları geri yazılır (silinmişse yeniden oluşturulur, diğer tiplere dokunulmaz); arayüz ve bileşen adları da döner. Ortak tip / bileşen adı başka arayüzleri etkiliyorsa önizleme bunları listeler. Sonuç hash'i snapshot'la tutmazsa işlem rollback edilir (409).
- `InterfaceOut.latest_version` / `has_draft_changes` liste route'unda güncel hash ile son versiyonun hash'i karşılaştırılarak hesaplanır (hiç versiyon yoksa taslak sayılır).
- `contract.validate_interface()` kaydı engelleyen hataları (`error`) üretir: tanımsız tip, boyutsuz `array`, tekrarlanan servis/mesaj/parametre/alan adı, enum'da tekrarlanan değer, taşan bitfield, geçersiz C++ adı / anahtar kelime, kendini değer olarak içeren struct, ayrılmış aralıktaki mesaj ID'si (≥ `0xFF00`, sistem mesajlarına ayrılmış; `0xFF00` = arayüz handshake'i). Boş servis/arayüz yalnızca `warning`.
- Proje sürümü kullanıcının adlandırdığı bir seçkidir: her arayüz için bir versiyon, her zaman düzenlenebilir. Editör üst bandında seçilen sürüm (yalnızca UI state'i, varsayılan en yenisi) `frontend/src/lib/versionStatus.ts` ile rozetlere çevrilir: sürümdeki versiyon güncel değilse, taslak değişiklik varsa ya da arayüz sürümde yoksa arayüz listesinde, canvas kenarında ve iki bileşen kartında amber işaret çıkar.
- Zamanlar API'de UTC `...Z` döner (SQLite tz saklamaz).
- Kod üretimi her zaman güncel halden yapılır (sürümden üretim yok). Üretilen koda handshake için versiyon ve hash'in ilk 8 baytı gömülür (aşağıda "Arayüz handshake'i"); `InterfaceOut.contract_hash` tam hash'i döner. Hash bileşen/arayüz/mesaj ID'lerini de içerdiği için başka bir DB'de kurulan aynı görünümlü proje farklı hash verir.

### Proje yetkileri (`backend/app/auth/permissions.py`)

Roller sıralıdır: `VIEWER < EDITOR < OWNER`. Tüm router'lar `require_project_role(project_id, user, db, min_role)` kullanır — üye değilse 404, rol yetersizse 403.

| İşlem | En az |
|---|---|
| Tüm GET'ler, kod önizleme/indirme, versiyon geçmişi/karşılaştırma, geri alma önizlemesi | VIEWER |
| Test senaryoları ve scenario-entries (oluştur/düzenle/sil/sırala) | VIEWER |
| Bileşen, arayüz, servis, mesaj, parametre, tip; versiyon kaydı, taslağı geri alma; proje sürümleri | EDITOR |
| Proje adı/açıklaması, projeyi silme, üye ekle/rol değiştir/çıkar | OWNER |

- Projeyi oluşturan her zaman OWNER olur. Son OWNER'ın rolü düşürülemez / silinemez (409).
- Frontend: `lib/roles.ts` (`canEditDesign`, `isOwner`, etiketler); `components/projects/MembersEditor.tsx` proje oluşturma/düzenleme modallarında ve editör üst bandındaki "Üyeler" diyalogunda kullanılır. Okuyucuda editör salt-okunurdur (`RightPanel` / `TypesPanel` / `ReleasesModal` `readOnly` prop'u); Test Tool sayfası rolden bağımsızdır.

### Auth
bcrypt doğrudan kullanılır (passlib yok). Şifreler bcrypt'in 72-byte limitini aşmamak için önce SHA-256 hex'e çevrilir — bunu "sadeleştirme", mevcut hash'ler bozulur. JWT `python-jose` ile, 8 saat expiry. Secret `YAZIT_SECRET_KEY` (eski adı `IDL_SECRET_KEY`) env var'dan okunur; verilmezse rastgele üretilip `backend/.secret_key`'e yazılır (gitignore'da). Testler sabit bir anahtar verir.

**Kişisel erişim token'ları** (`app/auth/api_tokens.py`, `ApiToken` modeli; MCP sunucusu ve betikler için): biçim `yzt_<rastgele>`, DB'de yalnızca sha256'sı durur. `get_current_user` Bearer değeri `yzt_` ile başlıyorsa token tablosuna, değilse JWT'ye bakar; hangi yolla girildiği `request.state.api_token`'da durur. `read_only` token GET/HEAD/OPTIONS dışında 403 alır. Token yönetimi `get_session_user` ile yalnızca oturum JWT'sine açıktır (sızan token yeni token üretemez). `last_used_at` dakikada en fazla bir kez yazılır. Token'lar proje rollerini aşmaz; sahibinin yetkileriyle çalışır.

### Frontend Structure
- `src/App.tsx` — route'lar: `/login`, `/projects`, `/projects/:projectId`, `/projects/:projectId/test-tool`, `/assistant`
- `src/api/client.ts` — tüm axios çağrıları (base URL `/api`); 401 → token temizlenir, `/login`'e yönlendirilir
- `src/api/types.ts` — backend schema'larını yansıtan TypeScript interface'leri
- `src/api/testAgentClient.ts` — test-agent WebSocket istemcisi (`{id, method, params}` komutları, `{event, ts, payload}` event'leri)
- `src/store/authStore.ts` — Zustand auth store
- `src/pages/Projects.tsx`, `src/pages/Login.tsx`
- `src/pages/ProjectEditor.tsx` — ana editör: sol panel (interface tanımı + tipler), sağ panel (React Flow canvas + alt liste), kod önizleme ve Test Tool sekmeleri
- `src/pages/AssistantConnect.tsx` — "Asistana bağla": token oluştur/iptal, istemci sekmeleri (Claude Code / OpenCode / Claude Desktop / Cursor) için hazır komut/config (`lib/mcpConfig.ts`), npx (varsayılan) ya da ZIP ile elle kurulum. Projeler üst bandından ve profil menüsünden açılır
- `src/pages/TestToolRunnerPage.tsx` — test aracı: aktif bileşen seçimi, bağlantı ayarları, senaryo/adım editörü, run kontrolü, event log
- `src/components/canvas/` — React Flow custom node (`ComponentNode`), edge (`InterfaceEdge`), `CustomMiniMap`
- `src/components/panels/` — `RightPanel` (servis/mesaj/parametre ağacı + sağda ekleme/düzenleme inspector'ı, `@dnd-kit` ile mesaj sıralama), `TypesPanel` (struct/enum/bitfield), `CodePreviewPanel`, `TestToolPanel` (runner sayfasına giriş)
- `src/components/projects/MembersEditor.tsx` — üye arama + rol seçimi
- `src/components/ui/` — `Modal`, `ContextMenu`

Vite dev proxy: `/api/*` → `http://localhost:8000/*` (prefix'i soyar).

### Code Generation (`backend/app/codegen/generator.py`)

Her bileşen için ZIP üretir. Üretilen dosya seti:

| Dosya | Açıklama |
|---|---|
| `Serializer.hpp` | `write_be` / `read_be` template helpers (float dahil) |
| `Types.hpp` | Proje genelinde struct/enum/bitfield tanımları (custom type varsa) |
| `{A}_{B}_{Svc}.hpp/.cpp` | Somut servis sınıfı — `send*()` metodları + gelen mesaj dispatch'i |
| `I{A}_{B}_{Svc}Sender.hpp` | Outgoing mesajlar için pure virtual interface (mock testleri için) |
| `I{A}_{B}_{Svc}Receiver.hpp` | Incoming mesajlar için pure virtual handler interface |
| `CMakeLists.txt` | `YAZIT_COMM_DIR` değişkeni üzerinden `add_subdirectory` ile comm-lib'i alır; `_iface` yalnızca `yazit-channel`'a, `_example` ayrıca `yazit-comm`'a linklenir |
| `example.cpp` | Kanal kurulumu için iskelet kod |

Servis sınıfı her zaman `I{...}Sender`'ı extend eder ve constructor'da `IChannel::setMessageHandler` ile `setConnectedHandler` çağırır. Receiver referansı constructor'a geçirilir, gelen mesajlar `handleRawMessage_` üzerinden dispatch edilir.

**Arayüz handshake'i.** Kanal bağlanınca (`IChannel::setConnectedHandler`) her servis karşı tarafa bir handshake mesajı gönderir; iki taraf da gönderir, cevap mantığı yok. Mesaj `0xFF00` (`kHandshakeId`), normal mesajlar gibi `write_be`/`read_be` ile yazılır:
```
uint32 interface_id   // arayüzün DB ID'si (kInterfaceId)
uint32 sender_id      // gönderen bileşenin DB ID'si (kLocalComponentId)
uint32 version        // güncel hal son kaydedilmiş versiyonla aynıysa o numara, değilse 0
uint64 contract_hash  // sözleşme sha256'nın ilk 8 baytı (kContractHash)
```
- Hash `versioning/service.live_contract_info()` → `contract.build_contract()` + `contract_hash()`'ten gelir (aşağıdaki "Versiyonlama"); iki taraf aynı hash'i taşır.
- Alıcı sırayla kontrol eder ve ilk hatayı `std::cerr`'e yazar: yanlış arayüz (`interface_id`), yanlış bileşen (`sender_id` ≠ `kRemoteComponentId`; aynı tarafın bağlanması burada yakalanır), versiyon farkı, aynı versiyon ama farklı hash. Uyumluysa `handshake ok` (`std::cout`).
- Uyumlu olana kadar (`isPeerCompatible()`) `send*()` göndermez, gelen veri mesajları düşer. Her yeni bağlantıda durum sıfırlanır ve handshake yeniden gider.
- Başka bir kütüphane için adaptörün tek ek yükümlülüğü bağlanınca connected handler'ı çağırmak.
- Kısıt: kanalın tek message/connected handler'ı olduğundan handshake de kanal başına tek servis varsayımıyla çalışır.

**Mesaj ID'si = DB'deki `message.id`** (`static constexpr uint16_t k{Msg}Id`). DB silinip yeniden kurulursa ID'ler değişir; daha önce üretilmiş kod ve export edilmiş senaryolar (`messageId`) uyumsuz hale gelir. Silinen bir mesajın ID'si tekrar verilmez: `Message` insert'inde ID `id_counters` tablosundaki sayaçtan atanır (`models.py`'deki `before_insert` listener'ı; sayaç startup'ta mevcut en büyük ID ile tohumlanır) — aksi halde eski versiyon snapshot'larındaki bir ID başka bir mesajı gösterirdi.

Serialization: integer'lar byte-by-byte big-endian; float/double için `memcpy` + uint reinterpret; string ve `list` 4-byte length prefix + içerik; `array` length prefix'siz sabit sayıda eleman; struct alanları tanım sırasıyla (struct'lar `#pragma pack`'siz; alanlar mesaj parametreleriyle aynı yardımcılarla yazılır, bool/string/list/array dahil); enum/bitfield `base_type` olarak.

`Serializer.hpp`'deki tüm `read_*` fonksiyonları (`read_be`, `read_bool`, `read_string`, Types.hpp'deki `read_{Type}`) offset'i `size_t&` ile alıp kendisi ilerletir — üretilen kodda elle `off += ...` yazılmaz. Okumalar `ensure_available` ile sınır kontrollüdür; kısa/bozuk payload `DecodeError` fırlatır, `handleRawMessage_` bunu yakalayıp mesajı düşürür. Python tarafında yazma/okuma satırları tek yerde üretilir: `_write_lines` / `_read_lines` (parametreler ve struct alanları ortak).

### comm-lib — IChannel Mimarisi

```
IChannel  (include/yazit/IChannel.hpp, namespace yazit, target yazit-channel)
 ├── TcpClientChannel  — host:port'a bağlanan TCP client
 └── TcpServerChannel  — port dinleyip tek client kabul eden TCP server
```

Üretilen servis kodu yalnızca `IChannel`'a bağlıdır; başka bir haberleşme kütüphanesi kullanmak için `yazit::IChannel`'ı implemente eden bir adaptör yazmak ve yalnızca `yazit-channel`'a linklemek yeterli (framing'i karşı tarafla uyumlu tutmak adaptörün işi).

Her iki implementation simetrik API sunar:
```cpp
channel->setMessageHandler(...);   // gelen mesaj callback'i
channel->setStateHandler(...);     // state geçiş callback'i
channel->setConnectedHandler(...); // her bağlantı kurulduğunda, ilk mesajdan önce (üretilen servisler handshake için kullanır)
channel->setReconnectInterval(...); // 0 = reconnect yok (default)
channel->open();    // non-blocking, background worker thread başlatır
channel->close();   // thread'i join'ler, state'i Idle'a döndürür
channel->send(type, payload);
channel->state();   // thread-safe atomic okuma
```

State machine: `Idle → Connecting → Connected → Disconnected`

- `TcpClientChannel`: `open()` → background'da `connect()` dener; başarısız + reconnectInterval>0 ise bekleyip tekrar dener.
- `TcpServerChannel`: `open()` → listen socket bir kez oluşturulur, `accept()` döngüsü background'da çalışır.
- Her ikisi de handler'ları mutex altında copy edip dışarıda çağırır (deadlock yok).
- Windows'ta WSAStartup, `TcpFraming.hpp`'deki `inline` değişken ile her channel TU'sunda garantilenir (`Platform.cpp`'ye bağımlılık yok).

### Wire Framing
```
[msg_type : uint16_t (2B BE)] [payload_size : uint32_t (4B BE)] [payload : N bytes]
```
`TcpFraming.hpp` (internal, `src/` altında) — `closeSocket`, `recvExact`, `sendFrame` helper'ları. Test agent aynı framing ve serialization'ı `test-agent/src/index.js` içinde JS ile yeniden uygular — wire formatı değişirse ikisini birlikte güncelle.

### Test Tool (frontend runner + test-agent)

- Senaryolar **test edilen gerçek bileşenin** bakış açısıyla yazılır; agent karşı tarafı simüle eder:
  - `IN` adımı: agent mesajı gerçek bileşene **enjekte eder** (parametre değerleriyle encode edip gönderir).
  - `OUT` adımı: agent gerçek bileşenden o `messageId`'li frame'i **bekler** (adım başına 7 sn) ve parametreleri decode edip beklenen değerlerle karşılaştırır. Farklı ID'li frame'ler `run.message.observed` olarak loglanıp atlanır.
- Bir run birden çok link açabilir: adımlarda geçen her simüle peer için bir TCP link (`plan.links[]`, adımda `linkId` = peer id). Hepsi agent'ın tek Node.js event loop'unda, thread'siz yönetilir; her linkin kendi frame kuyruğu vardır, OUT adımı yalnızca kendi linkini dinler. Eski tekil `plan.link` hâlâ kabul edilir. UI'daki rol **simüle edilen peer'in** (yani agent'ın) rolüdür: SERVER → agent `0.0.0.0:port`'ta dinler (host alanı gizli; başka kartlardaki bileşen PC'nin ağ IP'siyle bağlanabilir), CLIENT → agent girilen host:port'a bağlanır; CLIENT bağlantısı reddedilirse SERVER'a, SERVER portu doluysa CLIENT'a otomatik geçer (`run.link.role_fallback`).
- **Senaryolar DB'de** saklanır (düzenlemeler ~600 ms debounce ile otomatik `PATCH`'lenir; koşum durumu ve açık/kapalı bayrakları kaydedilmez). Bağlantı ayarları ve aktif bileşen seçimi **yalnızca UI state'inde** kalır.
- **Senaryo kütüphanesi** (üst bant → "Senaryolar", sağdan açılan çekmece): tüm sistem senaryoları + her bileşenin senaryoları gruplu listelenir (filtre/arama, grup bazında import/export). Silme yalnızca buradan yapılır; kart **koşulacak liste**dir — karttaki kaldır ikonu yalnızca bağlantıyı kaldırır, "Kütüphaneden ekle" ile geri eklenir.
- İki senaryo türü:
  - **Bileşen senaryosu**: bir bileşene ait (yalnızca onun kartına eklenir, kartta da düzenlenebilir), adımlar o bileşenin gözünden `IN`/`OUT`.
  - **Sistem senaryosu** (kütüphanenin "Sistem" grubu): bileşenler arası mesaj akışı, adımlar `Gönderen → Alıcı` (yön saklanmaz, `messageId`'den türetilir). Bileşen kartlarına **bağlı referans** olarak eklenir, kartta salt-okunurdur ve `frontend/src/lib/scenarioProjection.ts` ile o bileşenin gözünden projekte edilir: gönderen = bileşen & alıcı simüle → `OUT`; alıcı = bileşen & gönderen simüle → `IN`; karşı taraf da aktifse ya da bileşen adımda yoksa adım atlanır (kart başlığındaki göz ikonuyla gösterilir/gizlenir, run'a girmez).
- Export/import: bileşen senaryoları `.idltest.json` (`schemaVersion: "1.0"`, `kind: "idl-test-scenarios"`), sistem senaryoları `kind: "idl-system-scenarios"`. Import mevcutların üzerine yazmaz, DB'ye ekler.
- Adımlar `messageId` ile çözülür; `messageId`'si olmayan ya da projede bulunmayan adım koşturulmaz. Adım satırı: yön rozeti (Gelen/Giden) + `Service/Message`, satırın en sağında `Gönderen → Alıcı` (kullanıcı adımı yeniden adlandırdıysa o ad gösterilir).
- Bilinen kısıt: agent enum isimlerini (`RobotMode::Autonomous`) yalnızca üst seviye `OUT` parametrelerinde sayıya çevirir. `IN` adımlarında ve struct içindeki enum alanlarında isim `0` olarak kodlanır/karşılaştırılır — sayısal değer kullan.

- **Yerel test ajanı çekmecesi** (üst bant → "Yerel test ajanı", kütüphaneyle aynı sağ çekmece; aynı anda biri açık): bağlantı + günlük (son 500 olay, kaydı duraklat/temizle/dışa aktar). "Mesajlar" görünümü (`components/testtool/MessageLog.tsx`) olayları adım satırı biçiminde gösterir: IN'de gönderilen değerler UI'daki plandan (`runPlansRef`), OUT'ta ajanın çözdüğü değerler (`run.step.result.values`, uyuşmayanlar beklenenle birlikte), beklenmeyen frame'ler ham bayt olarak (`run.message.observed.payloadHex`, ilk 256 bayt). "Tüm olaylar" ham JSON.

Agent komutları: `agent.hello`, `agent.health`, `link.check`, `run.start`, `run.stop`. Event'ler: `run.plan.accepted`, `run.link.connected`, `run.link.handshake`, `run.started`, `run.message.injected`, `run.message.observed`, `run.step.result`, `run.finished`. OUT adımı zaman aşımına uğrarsa da `run.step.result` (`status: failed`, `reason`) gönderilir.

**Handshake (ajan).** UI run başında arayüzleri tazeler ve her linke aktif bileşen ile o peer arasındaki arayüzlerden `handshakes: [{interfaceId, interfaceName, localId (simüle peer), remoteId (gerçek bileşen), version, hash (16 hex)}]` ekler. Link açılınca ajan her biri için simüle peer adına handshake gönderir; bileşenden gelen `0xFF00` frame'leri adım kuyruğuna girmeden üretilen kodla aynı sırayla kontrol edilir ve `run.link.handshake` (`ok` | `wrong_interface` | `wrong_component` | `version_mismatch` | `contract_mismatch` | `no_response`, `expected`, `peer`) yayınlanır. Adımlardan önce 2 sn beklenir; `ok` dışındaki sonuç run'ı düşürür, handshake gelmemesi yalnızca uyarıdır. Günlükte "Handshake" satırı olarak görünür.

### MCP sunucusu (`mcp-server/`)

- İstemci oturum açılınca sunucuyu stdio ile ayrı process olarak başlatır; sürekli çalışan servis değildir. stdout protokole ayrılmıştır, günlük yalnızca stderr'e.
- Yalnızca REST API'yi sarar (`src/api.ts`); yetkiler token sahibinin proje rolleridir. Araçlar: okuma (`list_projects`, `get_project_overview`, `get_interface`, `get_types`, `preview_component_code`, `list_scenarios`, `validate_interface`), taslak tasarım (`create_component`, `create_interface`, `add_service`, `add_message`, `update_message`, `add_parameter`, `update_parameter`, `create_type`, `add_type_field`) ve `create_scenario`. Silme ve versiyon kaydı bilinçli olarak yok.
- Tasarım araçları her değişiklikten sonra taslak durumunu (`issues`) döner. Mesaj yönü `sender_component_id` ile verilir.
- `create_scenario` (`src/scenario.ts`) Test Tool'un saklama biçimini (`TestToolRunnerPage.tsx` → `stepToJson`) üretir, bileşen senaryosunda IN/OUT'u mesajın göndereninden türetir ve enum adlarını sayıya çevirir — saklama biçimi değişirse ikisini birlikte güncelle.
- Senaryo koşturma henüz MCP'de yok (planı frontend kuruyor; ajandaki koşturucunun modüle ayrılması gerekir).

## Conventions

- Commit'ler **Conventional Commits** formatında ve **İngilizce** (`feat:`, `fix:`, `docs:`, `chore:`, `refactor:` …). Commit mesajlarına `Co-Authored-By` satırı **eklenmez**.
- Uygun noktalarda (mantıksal olarak tamamlanmış, build'i geçen her iş parçasından sonra) **sormadan commit at**; her commit tek bir konuyu kapsasın. Push yalnızca istendiğinde yapılır.
- Tasarım kararları ve geçici plan notları için `.plans/` klasörünü kullan (gitignore'da).

## Key Constraints
- **DB schema changes**: `create_all` kolon eklemez/silmez — `backend/idl.db` sil veya `ALTER TABLE` ile kolon ekle; restart.
- **Mesaj ID'leri DB'ye bağlı**: DB'yi sıfırlamak üretilmiş kodu ve export edilmiş senaryoları geçersiz kılar.
- **Tailwind theme** (`frontend/tailwind.config.js`): Tüm sayfalar (Login, Projects, ProjectEditor ve panelleri, TestToolRunnerPage) `canvas` / `edge` / `ink*` / `brand*` (çivit) / `mint` token'larını, `Modal tone="light"`'ı ve `components/ui/styles.ts`'teki ortak form/buton sınıflarını kullanır; renkli bantlar `#1e1b4b → #2e2a78 → #22406e` gradyanı. Panel başlık şeritleri `PANEL_TONE` (brand / violet / sky / teal) ile renklendirilir. Eski `primary` / `surface*` token'ları yalnızca `Modal`'ın varsayılan koyu tonunda kalmıştır. Font: Geist + Geist Mono.
- **IChannel impl'leri**: `open()` çağrılmadan önce handler'lar ve reconnect interval set edilmeli. `close()` idempotent değil — `Idle` state'deyken çağrılmamalı.
