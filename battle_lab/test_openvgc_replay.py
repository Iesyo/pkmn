import unittest
from unittest.mock import patch
from battle_lab.openvgc_replay import replay_url, fetch_log


class ReplayLinkTests(unittest.TestCase):
    def test_normalize_showdown_url(self):
        base = "https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-1234"
        for suffix in ("", "/", ".log", ".json"):
            self.assertEqual(replay_url(base + suffix), base)

    def test_reject_other_origins_and_paths(self):
        for url in (
            "http://replay.pokemonshowdown.com/example-1",
            "https://replay.pokemonshowdown.com.evil.example/example-1",
            "https://example.com/example-1",
            "https://replay.pokemonshowdown.com:443/example-1",
            "https://replay.pokemonshowdown.com@example.com/example-1",
            "https://replay.pokemonshowdown.com/example/1",
            "https://replay.pokemonshowdown.com/example-1?extra=1",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                replay_url(url)

    @patch("battle_lab.openvgc_replay.build_opener")
    def test_download_only_log(self, opener):
        opener.return_value.open.return_value.__enter__.return_value.read.return_value = b"|turn|1"
        base = "https://replay.pokemonshowdown.com/gen9championsvgc2026regmd-1234"
        self.assertEqual(fetch_log(base), "|turn|1")
        req = opener.return_value.open.call_args.args[0]
        self.assertEqual(req.full_url, base + ".log")
