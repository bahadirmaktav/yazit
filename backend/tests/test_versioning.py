def _new_interface(client, auth):
    """Kendi bileşenleri ve tek mesajlı servisiyle yeni proje + arayüz kurar."""
    pid = client.post("/projects/", headers=auth, json={"name": "Versioning test"}).json()["id"]
    a = client.post(f"/projects/{pid}/components/", headers=auth, json={"name": "Alpha"}).json()["id"]
    b = client.post(f"/projects/{pid}/components/", headers=auth, json={"name": "Beta"}).json()["id"]
    iid = client.post(f"/projects/{pid}/interfaces/", headers=auth,
                      json={"name": "Link", "component_a_id": a, "component_b_id": b}).json()["id"]
    base = f"/projects/{pid}/interfaces/{iid}"
    sid = client.post(f"{base}/services/", headers=auth, json={"name": "Main"}).json()["id"]
    mid = client.post(f"{base}/services/{sid}/messages/", headers=auth,
                      json={"name": "Hello", "direction": "A_TO_B"}).json()["id"]
    msg = f"{base}/services/{sid}/messages/{mid}"
    return base, msg


def _issues(client, auth, base):
    return client.get(f"{base}/versions/draft", headers=auth).json()["issues"]


def test_save_version_and_hash_is_stable(client, auth):
    base, msg = _new_interface(client, auth)
    client.post(f"{msg}/parameters/", headers=auth, json={"name": "seq", "type_name": "uint32"})

    draft = client.get(f"{base}/versions/draft", headers=auth).json()
    assert draft["has_changes"] and draft["suggested_number"] == 1
    assert not [i for i in draft["issues"] if i["level"] == "error"]

    r = client.post(f"{base}/versions/", headers=auth, json={"note": "first"})
    assert r.status_code == 201, r.text
    assert r.json()["number"] == 1
    assert r.json()["contract_hash"] == draft["contract_hash"]

    # Değişiklik yoksa ikinci kayıt reddedilir, hash aynı kalır
    assert client.post(f"{base}/versions/", headers=auth, json={}).status_code == 409
    again = client.get(f"{base}/versions/draft", headers=auth).json()
    assert again["has_changes"] is False
    assert again["contract_hash"] == draft["contract_hash"]


def test_unsized_array_blocks_save(client, auth):
    base, msg = _new_interface(client, auth)
    client.post(f"{msg}/parameters/", headers=auth,
                json={"name": "values", "type_name": "uint8", "collection_kind": "array"})
    assert any(i["level"] == "error" for i in _issues(client, auth, base))
    assert client.post(f"{base}/versions/", headers=auth, json={}).status_code == 422


def test_undefined_type_and_keyword_are_errors(client, auth):
    base, msg = _new_interface(client, auth)
    client.post(f"{msg}/parameters/", headers=auth, json={"name": "class", "type_name": "NoSuchType"})
    errors = [i for i in _issues(client, auth, base) if i["level"] == "error"]
    assert len(errors) >= 2


def test_discard_restores_last_version(client, auth):
    base, msg = _new_interface(client, auth)
    client.post(f"{base}/versions/", headers=auth, json={})
    saved_hash = client.get(f"{base}/versions/draft", headers=auth).json()["contract_hash"]

    client.post(f"{msg}/parameters/", headers=auth, json={"name": "extra", "type_name": "bool"})
    assert client.get(f"{base}/versions/draft", headers=auth).json()["has_changes"] is True

    assert client.post(f"{base}/versions/discard", headers=auth).status_code == 200
    draft = client.get(f"{base}/versions/draft", headers=auth).json()
    assert draft["has_changes"] is False
    assert draft["contract_hash"] == saved_hash
