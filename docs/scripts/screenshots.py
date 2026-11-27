"""README görsellerini yeniden çeker.

Gerekenler: backend (:8000), frontend (:5173), test ajanı (:8787), `admin`/`admin` kullanıcısının
örnek projesi (proje ID 1) ve ayrı bir terminalde `py docs/scripts/mock_pong.py` (sahte Robot).
Playwright: `py -m pip install playwright && py -m playwright install chromium`.

    py docs/scripts/screenshots.py <png klasörü>

PNG'ler 2400x1500 çıkar; README'deki .webp'ler bunlardan Pillow ile (quality 84) üretildi.
"""
import json, sys, urllib.request
from playwright.sync_api import sync_playwright

OUT = sys.argv[1]
BASE = "http://localhost:5173"
req = urllib.request.Request(BASE + "/api/auth/login", data=json.dumps({"username": "admin", "password": "admin"}).encode(),
                             headers={"Content-Type": "application/json"}, method="POST")
tok = json.load(urllib.request.urlopen(req))["access_token"]


def editor(page):
    page.goto(BASE + "/projects/1"); page.wait_for_timeout(1200)
    page.get_by_role("button", name="Control").first.click(); page.wait_for_timeout(1000)


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1600, "height": 1000}, device_scale_factor=1.5)

    # Giriş sayfası (oturumsuz)
    page = ctx.new_page()
    page.goto(BASE + "/login"); page.wait_for_timeout(1000)
    page.screenshot(path=f"{OUT}/login.png")
    page.close()

    ctx.add_init_script(f"localStorage.setItem('token', '{tok}')")
    page = ctx.new_page()

    # Editör: mesaj düzenleme
    editor(page)
    page.get_by_text("MoveTo", exact=True).first.click(); page.wait_for_timeout(500)
    page.get_by_title("Mesajı düzenle").nth(1).click(); page.wait_for_timeout(800)
    page.screenshot(path=f"{OUT}/editor.png")

    # Kod önizleme: Robot, servis başlığı
    page.get_by_title("Kapat (Esc)").click(); page.wait_for_timeout(300)
    page.get_by_role("button", name="Kodu üret").nth(1).click(); page.wait_for_timeout(1500)
    page.get_by_text("Robot_GroundStation_Motion.hpp", exact=False).first.click(); page.wait_for_timeout(800)
    page.screenshot(path=f"{OUT}/code.png")

    # Versiyon geçmişi
    editor(page)
    page.get_by_title("Versiyon geçmişi", exact=False).first.click(); page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/history.png")
    page.keyboard.press("Escape"); page.wait_for_timeout(400)

    # Proje sürümleri: 1.2.0-rc (VideoStream yok, karışık versiyonlar)
    page.get_by_role("button", name="Sürümleri yönet").click(); page.wait_for_timeout(1000)
    page.get_by_role("button", name="1.2.0-rc").click(); page.wait_for_timeout(800)
    page.screenshot(path=f"{OUT}/releases.png")
    page.keyboard.press("Escape")

    # Test aracı: Robot + Camera, iki senaryo koşulur
    page.goto(BASE + "/projects/1/test-tool"); page.wait_for_timeout(2000)
    page.get_by_role("button", name="Aktif bileşenler").click(); page.wait_for_timeout(400)
    page.get_by_role("checkbox").nth(1).check(); page.get_by_role("checkbox").nth(2).check(); page.wait_for_timeout(400)
    page.get_by_role("button", name="Aktif bileşenler").click(); page.wait_for_timeout(400)
    page.get_by_role("button", name="Yerel test ajanı").click(); page.wait_for_timeout(800)
    page.get_by_role("button", name="Bağlan", exact=True).last.click(); page.wait_for_timeout(1500)
    page.get_by_title("Kapat").last.click(); page.wait_for_timeout(600)
    page.get_by_placeholder("9100").first.fill("9100"); page.wait_for_timeout(300)
    page.get_by_title("Çalıştır").nth(0).click(); page.wait_for_timeout(5000)
    hdr = page.get_by_text("6 - Intentional FAIL", exact=False).first
    hdr.scroll_into_view_if_needed()
    hdr.locator("xpath=ancestor::div[.//button[@title='Çalıştır']][1]").get_by_title("Çalıştır").first.click()
    page.wait_for_timeout(5000)
    page.get_by_text("1 - Ping / Pong", exact=False).first.scroll_into_view_if_needed(); page.wait_for_timeout(300)
    page.get_by_role("button", name="Yerel test ajanı").click(); page.wait_for_timeout(1200)
    drawer_rows = page.get_by_text("Status/Pong", exact=True)
    drawer_rows.last.click(); page.wait_for_timeout(600)
    page.screenshot(path=f"{OUT}/testtool.png")

    # Asistana bağla
    page.goto(BASE + "/assistant"); page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/assistant.png")
    b.close()
