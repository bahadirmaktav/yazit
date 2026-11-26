from fastapi import FastAPI
from sqlalchemy import inspect, text
from fastapi.middleware.cors import CORSMiddleware

from app.database import Base, engine
from app.routers import (
    auth, codegen, components, interfaces, messages, parameters, projects, scenarios, services, types,
)

# Tabloları oluştur (SQLite — migration gerekmez)
Base.metadata.create_all(bind=engine)


def _add_missing_columns() -> None:
    """create_all mevcut tablolara kolon eklemez; sonradan eklenen basit kolonları burada tamamla."""
    added = {("messages", "order"): 'INTEGER NOT NULL DEFAULT 0'}
    insp = inspect(engine)
    with engine.begin() as conn:
        for (table, column), ddl in added.items():
            if table in insp.get_table_names() and column not in {c["name"] for c in insp.get_columns(table)}:
                conn.execute(text(f'ALTER TABLE {table} ADD COLUMN "{column}" {ddl}'))


_add_missing_columns()

app = FastAPI(title="IDL API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],  # Vite dev server
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(projects.router)
app.include_router(components.router)
app.include_router(interfaces.router)
app.include_router(services.router)
app.include_router(messages.router)
app.include_router(parameters.router)
app.include_router(types.router)
app.include_router(codegen.router)
app.include_router(scenarios.router)


@app.get("/health")
def health():
    return {"status": "ok"}
