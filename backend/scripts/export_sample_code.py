"""Örnek projenin her bileşeni için üretilen kodu diske yazar (CI'daki C++ derleme kontrolü için).

Usage (from backend/):
    py -m scripts.export_sample_code <out_dir>

Geçici bir veritabanı kullanır; backend/idl.db'ye dokunmaz. Her bileşen <out_dir>/<Bileşen>_generated/
altına yazılır ve klasör adları stdout'a satır satır basılır.
"""
import os
import sys
import tempfile
from pathlib import Path

_tmp = tempfile.mkdtemp(prefix="yazit-export-")
os.environ["YAZIT_DATABASE_URL"] = f"sqlite:///{os.path.join(_tmp, 'export.db')}"
os.environ.setdefault("YAZIT_SECRET_KEY", "export-only")  # backend/.secret_key üretilmesin

import app.main  # noqa: E402,F401  (tablolar + startup adımları)
from app.auth.jwt import hash_password  # noqa: E402
from app.codegen.generator import generate_preview  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models.models import CustomType, Interface, User  # noqa: E402
from app.samples.autonomous_robot import create_sample_project  # noqa: E402


def main(out_dir: Path) -> None:
    db = SessionLocal()
    user = User(username="export", hashed_password=hash_password("export"))
    db.add(user)
    db.flush()
    project = create_sample_project(db, user)
    db.commit()

    custom_types = db.query(CustomType).filter(CustomType.project_id == project.id).all()
    roots = set()
    for comp in project.components:
        interfaces = db.query(Interface).filter(
            Interface.project_id == project.id,
            (Interface.component_a_id == comp.id) | (Interface.component_b_id == comp.id),
        ).all()
        for f in generate_preview(comp, project, interfaces, custom_types):
            path = out_dir / f["name"]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f["content"], encoding="utf-8", newline="\n")
            roots.add(f["name"].split("/", 1)[0])
    db.close()
    for r in sorted(roots):
        print(r)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
