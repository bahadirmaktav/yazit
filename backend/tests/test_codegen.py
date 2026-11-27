import io
import zipfile


def test_generate_zip_for_every_sample_component(client, auth, sample_project):
    pid = sample_project["id"]
    for comp in client.get(f"/projects/{pid}/components/", headers=auth).json():
        r = client.get(f"/projects/{pid}/components/{comp['id']}/generate", headers=auth)
        assert r.status_code == 200, r.text
        # Dosyalar ZIP'te "<Bileşen>_generated/" gibi bir klasörün altında
        names = {n.rsplit("/", 1)[-1] for n in zipfile.ZipFile(io.BytesIO(r.content)).namelist()}
        assert {"Serializer.hpp", "Types.hpp", "CMakeLists.txt", "example.cpp"} <= names, comp["name"]
        # Her servis için somut sınıf + Sender/Receiver arayüzleri
        services = {n[:-4] for n in names if n.endswith(".cpp") and n != "example.cpp"}
        assert services, comp["name"]
        for svc in services:
            assert {f"{svc}.hpp", f"I{svc}Sender.hpp", f"I{svc}Receiver.hpp"} <= names


def test_preview_embeds_message_ids_and_handshake(client, auth, sample_project):
    pid = sample_project["id"]
    robot = next(c for c in client.get(f"/projects/{pid}/components/", headers=auth).json()
                 if c["name"] == "Robot")
    files = client.get(f"/projects/{pid}/components/{robot['id']}/preview", headers=auth).json()["files"]
    source = "\n".join(f["content"] for f in files)
    assert "kHandshakeId" in source
    assert "kContractHash" in source
    assert "kMoveToId" in source
