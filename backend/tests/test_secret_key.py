import importlib

import app.auth.jwt as jwt_module


def test_env_secret_wins(monkeypatch):
    monkeypatch.setenv("YAZIT_SECRET_KEY", "from-env")
    assert jwt_module._load_secret_key() == "from-env"


def test_legacy_env_name_still_works(monkeypatch):
    monkeypatch.delenv("YAZIT_SECRET_KEY", raising=False)
    monkeypatch.setenv("IDL_SECRET_KEY", "legacy")
    assert jwt_module._load_secret_key() == "legacy"


def test_generated_secret_is_random_and_persisted(monkeypatch, tmp_path):
    monkeypatch.delenv("YAZIT_SECRET_KEY", raising=False)
    monkeypatch.delenv("IDL_SECRET_KEY", raising=False)
    secret_file = tmp_path / ".secret_key"
    monkeypatch.setattr(jwt_module, "_SECRET_FILE", secret_file)

    first = jwt_module._load_secret_key()
    assert len(first) >= 32
    assert secret_file.read_text(encoding="utf-8") == first
    # Yeniden başlatmada aynı anahtar okunur (oturumlar düşmez)
    assert jwt_module._load_secret_key() == first


def test_module_reload_keeps_working():
    importlib.reload(jwt_module)
    assert jwt_module.SECRET_KEY == "test-only-secret"
