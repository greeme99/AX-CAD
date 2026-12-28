"""12/28: playbook progress is kept with the account: what one browser ticks, another sees."""

URL = "/api/me/playbook-progress"


def _get(client, h):
    r = client.get(URL, headers=h)
    assert r.status_code == 200, r.text
    return r.json()["data"]["progress"]


def _patch(client, h, cases):
    return client.patch(URL, headers=h, json={"cases": cases})


def test_ticks_follow_the_account_and_stay_per_user(client, make_user, headers):
    make_user("kim", "DESIGNER")
    make_user("lee", "VIEWER")
    kim, lee = headers("kim"), headers("lee")
    assert _get(client, kim) == {}

    r = _patch(client, kim, {"T-1": [2, 0, 0], "T-2": [0, 1, 2, 3, 4]})
    assert r.status_code == 200, r.text
    assert r.json()["data"]["progress"] == {"T-1": [0, 2], "T-2": [0, 1, 2, 3, 4]}
    assert r.json()["data"]["updated_at"]

    # a second browser sends only what it changed: T-2 stays, T-1 is cleared, Q-1 is added
    _patch(client, kim, {"T-1": [], "Q-1": [1]})
    assert _get(client, kim) == {"T-2": [0, 1, 2, 3, 4], "Q-1": [1]}

    # someone else's progress is their own, and a viewer can keep progress too
    assert _get(client, lee) == {}
    assert _patch(client, lee, {"G-3": [0]}).status_code == 200
    assert _get(client, lee) == {"G-3": [0]}
    assert "G-3" not in _get(client, kim)


def test_needs_sign_in_and_refuses_odd_input(client, make_user, headers):
    assert client.get(URL).status_code == 401
    assert client.patch(URL, json={"cases": {"T-1": [0]}}).status_code == 401
    make_user("kim", "DESIGNER")
    kim = headers("kim")
    for bad in (
        {"T-1": [-1]},
        {"T-1": [100]},
        {"t-1": [0]},
        {"<script>": [0]},
        {"T-1": "0"},
    ):
        assert _patch(client, kim, bad).status_code == 422, bad
    assert client.patch(URL, headers=kim, json={"cases": {}, "x": 1}).status_code == 422
    assert _get(client, kim) == {}
