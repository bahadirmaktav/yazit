"""MCP sunucusu paketinin dağıtımı (`mcp-server/` → `npm run build` çıktısı).

Kimlik doğrulama istemez: paket gizli bilgi içermez, `npx` de token göndermeden indirir.
Dizin `YAZIT_MCP_DIST` ile değiştirilebilir (varsayılan: repo'daki `mcp-server/dist`).
"""
import json
import os
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

router = APIRouter(prefix="/mcp", tags=["mcp"])

_DEFAULT_DIST = Path(__file__).resolve().parents[3] / "mcp-server" / "dist"
_ARCHIVES = {
    "yazit-mcp.tgz": "application/gzip",
    "yazit-mcp.zip": "application/zip",
}


def _dist() -> Path:
    return Path(os.getenv("YAZIT_MCP_DIST", str(_DEFAULT_DIST)))


@router.get("/info")
def mcp_info():
    """UI'daki kurulum sayfası için: paket derlenmiş mi, hangi sürüm."""
    dist = _dist()
    available = all((dist / name).is_file() for name in _ARCHIVES)
    version = None
    try:
        version = json.loads((dist / "version.json").read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError):
        pass
    return {"available": available, "version": version}


@router.get("/{filename}")
def mcp_download(filename: str):
    if filename not in _ARCHIVES:
        raise HTTPException(status_code=404, detail="Dosya bulunamadı")
    path = _dist() / filename
    if not path.is_file():
        raise HTTPException(status_code=404,
                            detail="MCP paketi derlenmemiş (mcp-server/ içinde npm run build)")
    return FileResponse(path, media_type=_ARCHIVES[filename], filename=filename,
                        headers={"Cache-Control": "no-cache"})
