from fastapi import FastAPI
from sqlalchemy import inspect, text
from fastapi.middleware.cors import CORSMiddleware

from app.database import Base, engine
from app.routers import (
    auth, codegen, components, interfaces, mcp, members, messages, parameters, projects, releases,
    scenarios, services, tokens, types, users, versions,
)

# Tabloları oluştur (SQLite — migration gerekmez)
Base.metadata.create_all(bind=engine)


def _add_missing_columns() -> None:
    """create_all mevcut tablolara kolon eklemez; sonradan eklenen basit kolonları burada tamamla."""
    added = {
        ("messages", "order"): 'INTEGER NOT NULL DEFAULT 0',
        # Rol öncesi üyelikler projeyi yaratan kişiye aitti → sahip
        ("project_memberships", "role"): "VARCHAR(6) NOT NULL DEFAULT 'OWNER'",
    }
    insp = inspect(engine)
    with engine.begin() as conn:
        for (table, column), ddl in added.items():
            if table in insp.get_table_names() and column not in {c["name"] for c in insp.get_columns(table)}:
                conn.execute(text(f'ALTER TABLE {table} ADD COLUMN "{column}" {ddl}'))


_add_missing_columns()


def _seed_id_counters() -> None:
    """Mesaj ID sayacını mevcut en büyük ID ile başlat (ID'ler tekrar kullanılmasın)."""
    with engine.begin() as conn:
        if conn.execute(text("SELECT 1 FROM id_counters WHERE name = 'messages'")).first() is None:
            current = conn.execute(text("SELECT COALESCE(MAX(id), 0) FROM messages")).scalar()
            conn.execute(text("INSERT INTO id_counters (name, value) VALUES ('messages', :v)"), {"v": current})


_seed_id_counters()


def _normalize_version_contracts() -> None:
    """Eski snapshot'lardaki tip sırasını (ID → ad) güncelle ve hash'i yeniden hesapla."""
    import json

    from app.versioning.contract import canonical_json, contract_hash, normalize_contract

    with engine.begin() as conn:
        if "interface_versions" not in inspect(conn).get_table_names():
            return
        rows = conn.execute(text("SELECT id, contract FROM interface_versions")).all()
        for vid, raw in rows:
            contract = normalize_contract(json.loads(raw))
            canonical = canonical_json(contract)
            if canonical != raw:
                conn.execute(
                    text("UPDATE interface_versions SET contract = :c, contract_hash = :h WHERE id = :i"),
                    {"c": canonical, "h": contract_hash(contract), "i": vid},
                )


_normalize_version_contracts()

app = FastAPI(title="Yazit API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],  # Vite dev server
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(tokens.router)
app.include_router(projects.router)
app.include_router(members.router)
app.include_router(users.router)
app.include_router(components.router)
app.include_router(interfaces.router)
app.include_router(services.router)
app.include_router(messages.router)
app.include_router(parameters.router)
app.include_router(types.router)
app.include_router(codegen.router)
app.include_router(scenarios.router)
app.include_router(versions.router)
app.include_router(releases.router)
app.include_router(mcp.router)


@app.get("/health")
def health():
    return {"status": "ok"}
