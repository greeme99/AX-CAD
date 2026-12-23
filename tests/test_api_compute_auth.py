"""12/22 점검: the 2D constraint and dynamic block calculators need a signed-in user."""

import pytest

COMPUTE = [
    ("post", "/api/constraint2d/solve", {"entities": [], "constraints": []}),
    ("post", "/api/constraint2d/auto", {"entities": []}),
    ("post", "/api/constraint2d/params/eval", {"parameters": []}),
    ("post", "/api/dynamic-blocks/validate", {}),
    ("post", "/api/dynamic-blocks/evaluate", {}),
    ("post", "/api/dynamic-blocks/grip-move", {}),
    ("get", "/api/dynamic-blocks/param-types", None),
]


@pytest.mark.parametrize(("method", "path", "payload"), COMPUTE)
def test_compute_endpoints_need_login(client, method, path, payload):
    r = client.request(method.upper(), path, json=payload)
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "AUTH_REQUIRED"


def test_compute_endpoints_work_when_signed_in(client, make_user, headers):
    make_user("dana", "DESIGNER")
    h = headers("dana")
    assert client.get("/api/dynamic-blocks/param-types", headers=h).status_code == 200
    r = client.post(
        "/api/constraint2d/params/eval",
        json={"parameters": [{"name": "d1", "expression": "100"}]},
        headers=h,
    )
    assert r.status_code == 200
