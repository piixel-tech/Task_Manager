from app.core.config import Settings
from app.core.url_check import url_warnings

LIVE = "https://piixel-task-api.onrender.com"
TEST = "https://test-api.example.com"


def make(**kw) -> Settings:
    base = dict(ENVIRONMENT="development", FRONTEND_URL="http://localhost:5173", PUBLIC_BASE_URL="",
                FRAMEIO_REDIRECT_URI="http://localhost:8000/api/v1/integrations/frameio/callback")
    return Settings(**{**base, **kw})


def test_a_developer_machine_is_left_alone():
    assert url_warnings(make(), {}) == []


def test_localhost_on_a_deployed_server_is_reported_for_all_three():
    out = url_warnings(make(ENVIRONMENT="production", PUBLIC_BASE_URL="http://localhost:8000"), {})
    assert [w.split(" ")[0] for w in out] == ["FRAMEIO_REDIRECT_URI", "FRONTEND_URL", "PUBLIC_BASE_URL"]


def test_redirect_uri_pointing_at_the_live_server_from_a_test_server():
    s = make(FRONTEND_URL="https://test.example.com", FRAMEIO_REDIRECT_URI=LIVE + "/api/v1/integrations/frameio/callback")
    out = url_warnings(s, {"RENDER_EXTERNAL_URL": TEST})
    assert len(out) == 1 and out[0].startswith("FRAMEIO_REDIRECT_URI points to piixel-task-api.onrender.com")


def test_public_base_url_on_another_server_is_reported():
    s = make(FRONTEND_URL="https://test.example.com", PUBLIC_BASE_URL=LIVE, FRAMEIO_REDIRECT_URI=TEST + "/cb")
    out = url_warnings(s, {"RENDER_EXTERNAL_URL": TEST})
    assert len(out) == 1 and out[0].startswith("PUBLIC_BASE_URL points to")


def test_everything_matching_is_quiet():
    s = make(FRONTEND_URL="https://test.example.com", PUBLIC_BASE_URL=TEST, FRAMEIO_REDIRECT_URI=TEST + "/api/v1/integrations/frameio/callback")
    assert url_warnings(s, {"RENDER_EXTERNAL_URL": TEST}) == []
    assert url_warnings(s, {}) == []
