from bluety.karma import KarmaCache, KarmaGate, KarmaStatus
from bluety.prompt import karma_gate_message


class Clock:
    def __init__(self, now=1000.0):
        self.now = now

    def __call__(self):
        return self.now


def make_gate(tmp_path, fetcher, threshold=20, ttl=3600):
    cache = KarmaCache(tmp_path / "karma.json")
    clock = Clock()
    gate = KarmaGate(cache, fetcher, threshold=threshold, ttl=ttl, clock=clock)
    return gate, clock


def test_allowed_when_karma_at_threshold(tmp_path):
    gate, _ = make_gate(tmp_path, lambda u: 20)
    status = gate.check("Alice")
    assert status.allowed
    assert status.karma == 20
    assert status.missing == 0


def test_below_threshold_reports_missing(tmp_path):
    gate, _ = make_gate(tmp_path, lambda u: 7)
    status = gate.check("Bob")
    assert not status.allowed
    assert status.missing == 13


def test_negative_karma_reports_missing(tmp_path):
    gate, _ = make_gate(tmp_path, lambda u: -3)
    status = gate.check("Troll")
    assert not status.allowed
    assert status.missing == 23


def test_cache_hit_avoids_refetch(tmp_path):
    calls = []

    def fetcher(username):
        calls.append(username)
        return 30

    gate, _ = make_gate(tmp_path, fetcher)
    first = gate.check("Alice")
    second = gate.check("alice")
    assert first.karma == second.karma == 30
    assert not first.from_cache
    assert second.from_cache
    assert calls == ["Alice"]


def test_cache_is_refreshed_after_ttl(tmp_path):
    calls = []

    def fetcher(username):
        calls.append(username)
        return 5

    gate, clock = make_gate(tmp_path, fetcher, ttl=100)
    assert gate.check("Bob").karma == 5
    clock.now += 50
    assert gate.check("Bob").from_cache
    clock.now += 100
    assert not gate.check("Bob").from_cache
    assert len(calls) == 2


def test_cache_persists_to_disk(tmp_path):
    gate, _ = make_gate(tmp_path, lambda u: 42)
    gate.check("Alice")
    assert (tmp_path / "karma.json").is_file()
    reloaded = KarmaCache(tmp_path / "karma.json")
    assert reloaded.get("alice", ttl=3600, now=1001.0) == 42


def test_fetch_error_falls_back_to_stale_cache(tmp_path):
    def fetcher(username):
        raise RuntimeError("reddit down")

    gate, clock = make_gate(tmp_path, fetcher, ttl=10)
    gate.cache.set("Alice", 25, clock.now)
    clock.now += 100
    status = gate.check("Alice")
    assert status.karma == 25
    assert status.from_cache


def test_corrupt_cache_file_is_ignored(tmp_path):
    path = tmp_path / "karma.json"
    path.write_text("{not json", encoding="utf-8")
    cache = KarmaCache(path)
    assert cache.get("alice", ttl=100, now=0) is None


def test_gate_message_polish_mentions_missing_points():
    status = KarmaStatus("Bob", karma=7, threshold=20)
    message = karma_gate_message(status, "pl")
    assert "Bluety" in message
    assert "bot AI" in message
    assert "20" in message
    assert "7 pkt" in message
    assert "13 pkt" in message


def test_gate_message_english_mentions_missing_points():
    status = KarmaStatus("Bob", karma=7, threshold=20)
    message = karma_gate_message(status, "en")
    assert "Bluety" in message
    assert "AI bot" in message
    assert "at least 20 karma" in message
    assert "need 13 more" in message
