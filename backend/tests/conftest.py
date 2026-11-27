"""Testler geçici bir SQLite veritabanıyla çalışır; backend/idl.db'ye dokunulmaz."""
import itertools
import os
import tempfile

_DB_DIR = tempfile.mkdtemp(prefix="yazit-test-")
os.environ["YAZIT_DATABASE_URL"] = f"sqlite:///{os.path.join(_DB_DIR, 'test.db')}"
os.environ.setdefault("YAZIT_ALLOW_REGISTRATION", "1")
os.environ["YAZIT_SECRET_KEY"] = "test-only-secret"  # backend/.secret_key üretilmesin

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402  (startup kodu import sırasında geçici DB'de çalışır)

_counter = itertools.count(1)


@pytest.fixture(scope="session")
def client() -> TestClient:
    return TestClient(app)


def register(client: TestClient, prefix: str = "user") -> dict:
    """Yeni kullanıcı açar (örnek proje dahil); Authorization başlığını döner."""
    username = f"{prefix}{next(_counter)}"
    r = client.post("/auth/register", json={"username": username, "password": "test-password-1"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture
def auth(client: TestClient) -> dict:
    return register(client)


@pytest.fixture
def sample_project(client: TestClient, auth: dict) -> dict:
    projects = client.get("/projects/", headers=auth).json()
    assert len(projects) == 1, "Kayıtta örnek proje kurulmalı"
    return projects[0]
