from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.database import Base, engine
from app.routers import auth, codegen, components, interfaces, messages, parameters, projects, services, types

# Tabloları oluştur (SQLite — migration gerekmez)
Base.metadata.create_all(bind=engine)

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


@app.get("/health")
def health():
    return {"status": "ok"}
