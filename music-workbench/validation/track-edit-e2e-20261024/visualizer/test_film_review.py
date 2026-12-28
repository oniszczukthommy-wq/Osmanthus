"""Local film-review integration tests. No model keys or network requests."""

from copy import deepcopy
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

import numpy as np

if __package__:
    from . import film_review as film
else:
    import film_review as film


ORIGINAL = "a" * 32
REVISED = "b" * 32
CONFIRM = {"confirmed": True}


def timeline():
    return {
        "songId": "mix-demo", "ratio": "16:9", "style": 0, "start": 31.44, "end": 37.44,
        "shots": [
            {"start": 31.44, "end": 33.44, "scene": 0, "lens": 0, "locked": True, "clip": False},
            {"start": 33.44, "end": 35.44, "scene": 3, "lens": 1, "locked": False, "clip": True},
            {"start": 35.44, "end": 37.44, "scene": 1, "lens": 3, "locked": False, "clip": False},
        ],
    }


class FilmReviewTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name) / "exports"
        self.folder.mkdir()
        for key in (ORIGINAL, REVISED):
            (self.folder / f"{key}.mp4").write_bytes(key.encode())
            (self.folder / f"{key}.json").write_text("{}", encoding="utf-8")

        self.evidence = {"hasAudio": True, "duration": 6., "cuts": [], "black": [],
                         "still": [], "flags": [], "silence": []}
        self.inspect = self.stub(film, "inspect_film", self.evidence)
        self.silence = self.stub(film, "silent_intervals", [])
        self.enabled = self.stub(film.cloud, "enabled", True)
        self.stub(film.cloud, "models", {"review": "local", "director": "local", "camera": "local"})
        self.stub(film.cloud, "ask", None).side_effect = AssertionError("unexpected model call")
        self.watch = self.stub(film.cloud, "watch", None)
        self.propose = self.stub(film.cloud, "propose", None)
        self.check = self.stub(film.cloud, "check", None)
        self.outputs()

    def stub(self, module, name, result):
        double = Mock(return_value=result)
        changed = patch.object(module, name, double)
        changed.start()
        self.addCleanup(changed.stop)
        return double

    def outputs(self, affected=(3,)):
        rows = [{"id": f"shot-{n}", "visual": f"画面{n}", "audio": "歌声"}
                for n in range(1, 4)]
        issues = [{"id": f"shot-{n}", "at": n*2-1, "kind": "creative",
                   "problem": "转场生硬", "evidence": "色调突变", "fix": "改机位"}
                  for n in affected]
        self.review = {"summary": "建议微调", "observations": rows, "issues": issues}
        self.director = {"comparison": "", "decisions": [
            {"id": it["id"], "action": "change", "story": "穿过光环", "reason": "呼应副歌"}
            for it in issues]}
        self.camera = {"checks": [{"id": it["id"], "status": "accepted", "check": "复核构图",
                                   "scene": 2, "lens": 0, "reason": "减缓旋转"} for it in issues]}
        self.watch.return_value = self.review, {"role": "review"}
        self.propose.return_value = self.director, {"role": "director"}
        self.check.return_value = self.camera, {"role": "camera"}

    def attach(self, key=ORIGINAL, t=None, parent=None):
        return film.attach(self.folder, key, {"timeline": timeline() if t is None else t,
                                               "parentId": parent})

    def run_review(self, key=ORIGINAL):
        return film.review_film(self.folder, key, CONFIRM)["report"]

    def test_timeline_sanitizes_type_bounds_and_contiguous_song_times(self):
        invalid = [None, {}, dict(timeline(), shots=[]), dict(timeline(), songId="../other"),
                   dict(timeline(), style=True), dict(timeline(), ratio="7:8"),
                   dict(timeline(), end=float("inf")), dict(timeline(), unexpected=True)]
        for field, value in (("start", 32), ("end", 99), ("scene", True), ("lens", 6),
                             ("locked", "yes"), ("clip", 0), ("steady", 1), ("path", "/tmp/x")):
            candidate = timeline()
            candidate["shots"][1][field] = value
            invalid.append(candidate)
        for t in invalid:
            with self.subTest(t=t), self.assertRaises(ValueError):
                film.attach(self.folder, ORIGINAL, {"timeline": t})
        with self.assertRaises(ValueError):
            film.attach(self.folder, ORIGINAL, {})
        with self.assertRaises(ValueError):
            self.run_review()
        self.assertIsNone(film.info(self.folder, ORIGINAL)["timeline"])
        self.watch.assert_not_called()

    def test_opt_in_and_model_switch_before_media_or_upload(self):
        self.attach()
        for request in ({}, {"confirmed": 1}, {"confirmed": False}, {"confirmed": "true"},
                        dict(CONFIRM, key=ORIGINAL)):
            with self.subTest(request=request), self.assertRaises(ValueError):
                film.review_film(self.folder, ORIGINAL, request)
        self.enabled.return_value = False
        with self.assertRaises(ValueError):
            self.run_review()
        self.inspect.assert_not_called()
        self.watch.assert_not_called()

    def test_export_is_immutable_and_idempotent(self):
        self.assertEqual(self.attach(), self.attach())
        changed = timeline()
        changed["shots"][2]["lens"] = 4
        with self.assertRaises(ValueError):
            self.attach(t=changed)
        self.assertEqual(film.info(self.folder, ORIGINAL)["timeline"], timeline())
        (self.folder / f"{ORIGINAL}.mp4").write_bytes(b"modified")
        with self.assertRaises(ValueError):
            self.run_review()
        self.watch.assert_not_called()

    def test_requires_reviewed_parent_and_matching_source_timeline_and_protection(self):
        self.attach()
        with self.assertRaises(ValueError):
            self.attach(REVISED, parent=ORIGINAL)
        self.run_review()
        for bad in (ORIGINAL + "0", "../other", REVISED):
            with self.subTest(parent=bad), self.assertRaises(ValueError):
                self.attach(REVISED, parent=bad)
        mismatch = [dict(timeline(), songId="another"), dict(timeline(), ratio="9:16"),
                    dict(timeline(), style=2)]
        for index, field, value in ((0, "lens", 1), (1, "scene", 1), (0, "locked", False),
                                    (1, "clip", False), (2, "locked", True)):
            t = timeline()
            t["shots"][index][field] = value
            mismatch.append(t)
        shifted = timeline()
        shifted["shots"][1]["end"] = shifted["shots"][2]["start"] = 35.6
        mismatch.append(shifted)
        for t in mismatch:
            with self.subTest(t=t), self.assertRaises(ValueError):
                self.attach(REVISED, t, ORIGINAL)
        self.assertIsNone(film.info(self.folder, REVISED)["timeline"])

    def test_recheck_is_blind_then_shares_previous_accepted_findings_only(self):
        self.attach()
        self.outputs((1, 3))
        first = self.run_review()
        updated = timeline()
        updated["shots"][2].update(scene=2, lens=0, steady=True)
        self.attach(REVISED, updated, ORIGINAL)
        with self.assertRaises(ValueError):
            self.attach(REVISED, updated)
        self.outputs(())
        self.director["comparison"] = "第三镜已改善"
        result = self.run_review(REVISED)
        self.assertEqual(result["changes"], [])
        self.assertEqual(result["comparison"], "第三镜已改善")
        self.assertEqual(first, film.info(self.folder, ORIGINAL)["report"])
        self.assertEqual(self.watch.call_args.args, (self.folder / f"{REVISED}.mp4",
                                                     film.movie_shots(updated)))
        previous = self.propose.call_args.args[0]["previous"]
        self.assertEqual([s["id"] for s in previous["changed"]], ["shot-3"])
        self.assertEqual(previous["changed"][0]["before"]["scene"], 1)
        self.assertEqual(previous["changed"][0]["previousVisual"], "画面3")
        self.assertEqual([s["id"] for s in previous["priorFindings"]], ["shot-3"])

    def test_locked_and_imported_shots_never_modified_and_cache_prevents_repeat(self):
        self.attach()
        self.outputs((1, 2, 3))
        result = self.run_review()
        self.assertEqual([i["status"] for i in result["issues"]], ["manual", "manual", "accepted"])
        self.assertEqual([s["id"] for s in result["changes"]], ["shot-3"])
        self.assertTrue(result["changes"][0]["steady"])
        self.assertEqual([r["role"] for r in result["calls"]], ["review", "director", "camera"])
        self.assertEqual([s["start"] for s in self.watch.call_args.args[1]], [0, 2, 4])
        self.assertEqual(self.propose.call_args.args[0]["review"], self.review)
        self.assertEqual(self.check.call_args.args[2], self.director)
        self.assertEqual(film.info(self.folder, ORIGINAL)["timeline"], timeline())
        self.enabled.return_value = False
        self.assertEqual(self.run_review(), result)
        for fn in (self.inspect, self.silence, self.watch, self.propose, self.check):
            fn.assert_called_once()

    def test_bad_audio_or_duration_stops_before_first_call(self):
        self.attach()
        for has_audio, flags in ((False, ["missing_audio"]), (True, ["timeline_mismatch"])):
            self.evidence.update(hasAudio=has_audio, flags=flags)
            with self.assertRaises(ValueError):
                self.run_review()
        self.watch.assert_not_called()
        self.assertIsNone(film.info(self.folder, ORIGINAL)["report"])

    def test_black_silence_flags_disagreement_and_noop_downgrade_to_manual(self):
        e = self.evidence
        conditions = [
            dict(e, black=[{"start": 4.8, "end": 5.2}]),
            dict(e, silence=[{"start": 4.9, "end": 5.8}]),
            dict(e, flags=["av_start_offset"]),
            e, e,
        ]
        for i, evidence in enumerate(conditions):
            with self.subTest(case=i):
                self.outputs()
                if i == 3:
                    self.director["decisions"][0]["action"] = "manual"
                if i == 4:
                    self.camera["checks"][0].update(scene=1, lens=3)
                result = film.assemble(film.movie_shots(timeline()), evidence, self.review,
                                       self.director, self.camera, [])
                self.assertEqual(result["changes"], [])
                self.assertEqual(result["issues"][0]["status"], "manual")

    def test_untrusted_model_output_is_validated_before_next_role_and_never_saved(self):
        self.attach()
        for stage, mutate in [
            (0, lambda: self.review["observations"].reverse()),
            (0, lambda: self.review["issues"][0].update(at=35.44)),
            (0, lambda: self.review["issues"][0].update(at=True)),
            (0, lambda: self.review["issues"][0].update(evidence=" ")),
            (0, lambda: self.review["issues"].append(deepcopy(self.review["issues"][0]))),
            (0, lambda: self.review["issues"][0].update(id="shot-99")),
            (0, lambda: self.review.update(summary="x"*641)),
            (1, lambda: self.director.update(decisions=[])),
            (1, lambda: self.director["decisions"][0].update(action="apply")),
            (2, lambda: self.camera["checks"][0].update(scene=7)),
            (2, lambda: self.camera["checks"][0].update(lens=True)),
            (2, lambda: self.camera["checks"][0].update(status="unknown")),
        ]:
            with self.subTest(stage=stage, line=mutate.__code__.co_firstlineno):
                self.outputs()
                mutate()
                for fn in (self.watch, self.propose, self.check):
                    fn.reset_mock()
                with self.assertRaises(ValueError):
                    self.run_review()
                self.assertIsNone(film.info(self.folder, ORIGINAL)["report"])
                self.assertEqual(self.propose.call_count, int(stage >= 1))
                self.assertEqual(self.check.call_count, int(stage >= 2))

    def test_cloud_failure_preserves_original_and_releases_slot(self):
        self.attach()
        self.propose.side_effect = TimeoutError("interrupted")
        with self.assertRaises(TimeoutError):
            self.run_review()
        self.check.assert_not_called()
        self.watch.assert_called_once()
        self.propose.assert_called_once()
        self.assertIsNone(film.info(self.folder, ORIGINAL)["report"])
        self.propose.side_effect = None
        self.check.side_effect = ValueError("invalid reply")
        with self.assertRaises(ValueError):
            self.run_review()
        self.assertIsNone(film.info(self.folder, ORIGINAL)["report"])
        self.check.side_effect = None
        self.assertEqual(self.run_review()["verdict"], "revise")

    def test_concurrent_review_cannot_duplicate_requests(self):
        self.attach()
        with film.SLOT, self.assertRaises(ValueError):
            self.run_review()
        self.watch.assert_not_called()

    def test_media_change_while_camera_works_aborts_commit(self):
        self.attach()
        path = self.folder / f"{ORIGINAL}.mp4"
        def replace_source(*_):
            path.write_bytes(b"changed")
            return self.check.return_value
        self.check.side_effect = replace_source
        with self.assertRaises(ValueError):
            self.run_review()
        self.assertNotIn("report", film._read(self.folder, ORIGINAL))


@unittest.skipUnless(shutil.which("ffmpeg"), "needs FFmpeg")
class SilenceTests(unittest.TestCase):
    def test_one_active_channel_brief_pause_and_sustained_middle_and_end_silence(self):
        # Lossless stereo. A silent left channel alone must not trigger silence.
        samples = np.zeros((16000*4, 2), dtype="<i2")
        tone = 1500 * np.sin(2*np.pi*440*np.arange(len(samples))/16000)
        samples[:, 1] = tone
        samples[8000:11200, 1] = 0
        samples[16000:25600, 1] = 0
        samples[54400:, 1] = 0
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "测试.mp4"
            subprocess.run(["ffmpeg", "-v", "error", "-f", "s16le", "-ar", "16000", "-ac", "2",
                            "-i", "pipe:0", "-c:a", "alac", str(path)], check=True,
                           input=samples.tobytes(), capture_output=True, timeout=15)
            self.assertEqual(film.silent_intervals(path), [
                {"start": 1., "end": 1.6}, {"start": 3.4, "end": 4.}])
