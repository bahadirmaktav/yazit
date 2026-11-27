from tests.conftest import register


def test_health(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_requires_auth(client):
    assert client.get("/projects/").status_code == 401


def test_register_creates_sample_project(client, auth, sample_project):
    assert sample_project["name"] == "Autonomous Robot System"
    assert sample_project["my_role"] == "OWNER"

    pid = sample_project["id"]
    components = {c["name"] for c in client.get(f"/projects/{pid}/components/", headers=auth).json()}
    assert components == {"GroundStation", "Robot", "Camera"}

    interfaces = client.get(f"/projects/{pid}/interfaces/", headers=auth).json()
    by_name = {i["name"]: i for i in interfaces}
    assert set(by_name) == {"Control", "Vision", "VideoStream"}
    # Örnek proje Control'u bilerek taslakta bırakır
    assert by_name["Control"]["has_draft_changes"] is True
    assert by_name["Control"]["latest_version"] == 5
    assert by_name["Vision"]["has_draft_changes"] is False

    releases = [r["name"] for r in client.get(f"/projects/{pid}/releases/", headers=auth).json()]
    assert set(releases) == {"1.0.0", "1.1.0", "1.2.0-rc", "2.0.0"}


def test_duplicate_username_is_rejected(client):
    body = {"username": "Duplicate.User", "password": "test-password-1"}
    assert client.post("/auth/register", json=body).status_code == 201
    body["username"] = "duplicate.user"
    assert client.post("/auth/register", json=body).status_code == 409


def test_non_member_gets_404(client, sample_project):
    other = register(client, "outsider")
    assert client.get(f"/projects/{sample_project['id']}", headers=other).status_code == 404


def test_viewer_cannot_edit_design(client, auth, sample_project):
    pid = sample_project["id"]
    viewer = register(client, "viewer")
    viewer_id = client.get("/auth/me", headers=viewer).json()["id"]
    r = client.post(f"/projects/{pid}/members/", headers=auth, json={"user_id": viewer_id, "role": "VIEWER"})
    assert r.status_code == 201, r.text

    assert client.get(f"/projects/{pid}/components/", headers=viewer).status_code == 200
    assert client.post(f"/projects/{pid}/components/", headers=viewer, json={"name": "X"}).status_code == 403
    assert client.delete(f"/projects/{pid}", headers=viewer).status_code == 403


def test_read_only_token_blocks_writes(client, auth, sample_project):
    r = client.post("/auth/tokens/", headers=auth, json={"name": "ci", "read_only": True})
    assert r.status_code == 201, r.text
    token = {"Authorization": f"Bearer {r.json()['token']}"}
    pid = sample_project["id"]
    assert client.get(f"/projects/{pid}/components/", headers=token).status_code == 200
    assert client.post(f"/projects/{pid}/components/", headers=token, json={"name": "X"}).status_code == 403
