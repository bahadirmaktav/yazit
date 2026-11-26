# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Vision & Scope

**IDL Studio** — kullanıcıların bileşenler arası haberleşme arayüzlerini web UI üzerinden tanımladığı, buradan C++17 kodu ürettiği bir araç.

**Temel fikir:** Kullanıcı web arayüzünde "Component A, Component B'ye şu mesajları gönderir" şeklinde arayüzleri tanımlar. Sistem her bileşen için:
- Mesaj gönderme metodlarını içeren somut C++ sınıfı (`{CompA}_{CompB}_{Service}`)
- Gelen mesajlar için pure virtual handler interface'i (`I{CompA}_{CompB}_{Service}Receiver`)
- CMake projesi ve örnek kullanım kodu üretir.

**v1 Kapsam kararları:**
- Yalnızca TCP; port/server-client rolü kullanıcının kod seviyesinde kararı (IDL modelde yok)
- Binary serialization, big-endian, C++17
- Kod üretimi bileşen bazlı (her bileşen için ayrı ZIP)
- Mesaj parametreleri: primitifler inline fonksiyon argümanı, user-defined tipler const ref
- Kullanıcı tanımlı tipler (struct, enum) proje genelinde `Types.hpp`'de üretilir

**Üç bağımsız parça:**

1. **`comm-lib/`** — C++17 static library (`idl-comm`) — `IChannel` soyutlaması üzerinden TCP transport
2. **`backend/`** — FastAPI (Python) REST API + SQLite database + Jinja2-based C++ code generator
3. **`frontend/`** — React + TypeScript SPA (Vite) with a React Flow canvas for visual interface definition

## Commands

### Backend
```bash
cd backend
py -m uvicorn app.main:app --reload      # dev server on :8000
py scripts/create_user.py <username> <password>  # add a user (run from backend/)
```

### Frontend
```bash
cd frontend
npm install
npm run dev      # dev server on :5173 (proxies /api → :8000)
npm run build    # tsc + vite build
```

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

Çalıştırma (iki ayrı terminal):
```
.\robot_app.exe       # Terminal 1 — önce başlat (TCP server)
.\controller_app.exe  # Terminal 2 — sonra çalıştır (TCP client)
```

## Architecture

### Data Model (backend)
```
Project → Interface (component_a ↔ component_b)
               └── Service (name only)
                     └── Message (direction: A_TO_B | B_TO_A)
                           └── Parameter (name, type_name, order)
Project → Component
Project → CustomType (STRUCT | ENUM) → TypeField
```
`A_TO_B` her zaman component_a gönderir, component_b alır — modelde server/client rolü yok.

### API Layout
Tüm route'lar JWT Bearer token gerektirir (`/auth/login` hariç). URL yapısı:
```
/auth/...
/projects/{id}/components/{id}
/projects/{id}/interfaces/{id}/services/{id}/messages/{id}/parameters/{id}
/projects/{id}/types/{id}/fields/{id}
/projects/{id}/components/{id}/generate   ← returns ZIP blob
```
`Base.metadata.create_all()` startup'ta çalışır — migration aracı yok; schema değişikliklerinde `backend/idl.db` silinip restart gerekir.

### Auth
bcrypt doğrudan kullanılır (passlib yok). Şifreler bcrypt'in 72-byte limitini aşmamak için önce SHA-256 hex'e çevrilir. JWT `python-jose` ile, 8 saat expiry. Secret `IDL_SECRET_KEY` env var'dan okunur (dev için güvensiz default var).

### Frontend Structure
- `src/api/client.ts` — tüm axios çağrıları; 401 → `/login`'e yönlendirme
- `src/api/types.ts` — backend schema'larını yansıtan TypeScript interface'leri
- `src/store/` — Zustand auth store
- `src/pages/ProjectEditor.tsx` — ana editör: sol panel (interface tanımı + tipler), sağ panel (React Flow canvas + alt liste)
- `src/components/canvas/` — React Flow custom node (`ComponentNode`) ve edge (`InterfaceEdge`)
- `src/components/panels/RightPanel.tsx` — seçili interface için servis/mesaj/parametre ağacı
- `src/components/panels/TypesPanel.tsx` — custom struct/enum yönetimi

Vite dev proxy: `/api/*` → `http://localhost:8000/*` (prefix'i soyar).

### Code Generation (`backend/app/codegen/generator.py`)

Her bileşen için ZIP üretir. Üretilen dosya seti:

| Dosya | Açıklama |
|---|---|
| `Serializer.hpp` | `write_be` / `read_be` template helpers (float dahil) |
| `Types.hpp` | Proje genelinde struct/enum tanımları (custom type varsa) |
| `{A}_{B}_{Svc}.hpp/.cpp` | Somut servis sınıfı — `send*()` metodları + gelen mesaj dispatch'i |
| `I{A}_{B}_{Svc}Sender.hpp` | Outgoing mesajlar için pure virtual interface (mock testleri için) |
| `I{A}_{B}_{Svc}Receiver.hpp` | Incoming mesajlar için pure virtual handler interface |
| `CMakeLists.txt` | `IDL_COMM_DIR` değişkeni üzerinden `add_subdirectory` ile comm-lib'i alır |
| `example.cpp` | Kanal kurulumu için iskelet kod |

Servis sınıfı her zaman `I{...}Sender`'ı extend eder ve constructor'da `IChannel::setMessageHandler` çağırır. Receiver referansı constructor'a geçirilir, gelen mesajlar `handleRawMessage_` üzerinden dispatch edilir.

Serialization: integer'lar byte-by-byte big-endian; float/double için `memcpy` + uint reinterpret; string'ler 4-byte length prefix + raw bytes.

### comm-lib — IChannel Mimarisi

```
IChannel  (include/idl/IChannel.hpp)
 ├── TcpClientChannel  — host:port'a bağlanan TCP client
 └── TcpServerChannel  — port dinleyip tek client kabul eden TCP server
```

Her iki implementation simetrik API sunar:
```cpp
channel->setMessageHandler(...);   // gelen mesaj callback'i
channel->setStateHandler(...);     // state geçiş callback'i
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
`TcpFraming.hpp` (internal, `src/` altında) — `closeSocket`, `recvExact`, `sendFrame` helper'ları.

## Plans & Design Notes

Tasarım kararları ve geçici plan notları için `.plans/` klasörünü kullan (gitignore'da).

## Key Constraints
- **DB schema changes**: `backend/idl.db` sil, restart — `create_all` tablo oluşturur ama kolon drop/alter yapmaz.
- **Windows**: Python için `py` kullan (`python` değil).
- **Tailwind theme**: custom renkler `primary`, `primary-hover`, `surface`, `surface-raised`, `surface-border` — `frontend/tailwind.config.js`'de tanımlı.
- **IChannel impl'leri**: `open()` çağrılmadan önce handler'lar set edilmeli. `close()` idempotent değil — `Idle` state'deyken çağrılmamalı.
