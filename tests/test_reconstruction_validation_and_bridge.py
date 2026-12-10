import json, math, os, tempfile, threading, unittest, urllib.request
import cv2
import numpy as np
from reality_engine.ai_orchestrator import AIOrchestrator, validate_ai_envelope
from reality_engine.debugger import diagnose_discrepancy, compare_world_observation
from reality_engine.reconstruction import (
    CentroidTracker, analyze_video_tracking, tracking_to_world, reconstruct_stereo, reconstruction_to_world, triangulate_rays
)
from reality_engine.server import create_server
from reality_engine.validation import chamfer_distance, hausdorff_distance, estimate_uncertainty, measurement_errors, validate_geometry
from reality_engine.world import WorldSession


def _make_synthetic_video(path: str, frames: int = 24, fps: float = 20.0) -> None:
    fourcc = cv2.VideoWriter_fourcc(*"MJPG")
    writer = cv2.VideoWriter(path, fourcc, fps, (320, 240))
    if not writer.isOpened():
        raise RuntimeError("OpenCV VideoWriter MJPG unavailable")
    for i in range(frames):
        img = np.full((240, 320, 3), 25, dtype=np.uint8)
        cx = int(40 + i * 8)
        cy = int(120 + 20 * math.sin(i * 0.2))
        cv2.circle(img, (cx, cy), 14, (240, 240, 240), -1)
        writer.write(img)
    writer.release()


class TestReconstructionValidationAndBridge(unittest.TestCase):
    def test_teammate_centroid_tracker_scientific_fixes(self):
        tr = CentroidTracker(max_distance_px=50.0, meters_per_pixel=0.01)
        tr.update([{"x": 10.0, "y": 20.0}], frame_index=0, timestamp=0.0, sample=True)
        tr.update([{"x": 20.0, "y": 20.0}], frame_index=1, timestamp=0.5, sample=True)
        pts = tr.tracks[1].points
        # First sample velocity must be None (unknown), not fabricated 0.0
        self.assertIsNone(pts[0]["vx_px_s"])
        self.assertAlmostEqual(pts[1]["vx_px_s"], 20.0, places=2)
        self.assertAlmostEqual(pts[1]["vx_m_s"], 0.2, places=4)

    def test_opencv_video_tracking_and_world_conversion(self):
        fd, vid_path = tempfile.mkstemp(suffix=".avi")
        os.close(fd)
        try:
            _make_synthetic_video(vid_path)
            res = analyze_video_tracking(vid_path, frame_stride=2, meters_per_pixel=0.005)
            self.assertEqual(res["frame_count"], 24)
            self.assertTrue(len(res["trajectories"]) >= 1)
            self.assertEqual(len(res["provenance"]["sha256"]), 64)
            self.assertEqual(res["units"]["velocity"], "m/s")
            wres = tracking_to_world(res)
            self.assertEqual(wres["world"]["schema"], "rdbg.scene.v3")
            self.assertGreaterEqual(wres["trackedEntities"], 1)
            self.assertEqual(wres["world"]["entities"][0]["dynamics"]["mass"]["epistemic"], "unknown")
        finally:
            if os.path.exists(vid_path):
                os.unlink(vid_path)

    def test_calibrated_stereo_and_ray_triangulation(self):
        rng = np.random.default_rng(42)
        h, w, disp = 40, 80, 6
        tex = rng.integers(0, 255, size=(h, w), dtype=np.uint8)
        right = np.zeros_like(tex)
        right[:, :-disp] = tex[:, disp:]
        cal = {"schema": "rdbg.rectified-stereo.v1", "rectified": True, "fx": 120.0, "fy": 120.0, "cx": 40.0, "cy": 20.0, "baselineMeters": 0.1}
        st = reconstruct_stereo(tex, right, cal, max_disparity=12, stride=4)
        self.assertGreater(st["valid"], 5)
        expected_z = 120.0 * 0.1 / disp
        self.assertAlmostEqual(st["points"][0]["pointMeters"][2], expected_z, places=6)
        wres = reconstruction_to_world(st["points"], calibrated=True)
        self.assertEqual(wres["world"]["entities"][0]["epistemic"], "measured")
        self.assertEqual(wres["world"]["entities"][0]["material"]["density"]["epistemic"], "unknown")

        tri = triangulate_rays([{"origin": [0, 0, 0], "direction": [0, 0, 1]}, {"origin": [1, 0, 0], "direction": [-1, 0, 4]}])
        self.assertAlmostEqual(tri["pointMeters"][2], 4.0, places=6)

    def test_geometric_validation_chamfer_hausdorff_and_uncertainty(self):
        ref = [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]
        shifted = [[0.0, 0.0, 0.1], [1.0, 0.0, 0.1], [0.0, 1.0, 0.1]]
        c = chamfer_distance(shifted, ref)
        h = hausdorff_distance(shifted, ref)
        self.assertAlmostEqual(c["chamferDistance"], 0.1, places=9)
        self.assertAlmostEqual(h["hausdorffDistance"], 0.1, places=9)
        errs = measurement_errors([10.1, 20.1, 30.1], [10.0, 20.0, 30.0])
        self.assertAlmostEqual(errs["bias"], 0.1, places=9)
        unc = estimate_uncertainty([10.0, 10.2, 9.8, 10.1], instrument_std_uncertainty=0.05, unit="m")
        self.assertGreater(unc["expandedUncertainty"], unc["combinedStandardUncertainty"])
        rep = validate_geometry(shifted, ref, unit="m", calibrated=True, instrument_std_uncertainty=0.01)
        self.assertEqual(rep["schema"], "rdbg.geometry-validation.v1")
        self.assertAlmostEqual(rep["chamfer"]["chamferDistance"], 0.1, places=9)

    def test_discrepancy_diagnosis_and_ai_orchestrator(self):
        xs = np.linspace(0, 6, 20)
        exp = np.column_stack([xs, 2 * xs ** 2 + 1])
        res_off = diagnose_discrepancy(np.column_stack([xs, exp[:, 1] + 2.5]), exp)
        self.assertEqual(res_off["leadingHypothesis"], "constant_offset")
        res_sc = diagnose_discrepancy(np.column_stack([xs, exp[:, 1] * 1.3]), exp)
        self.assertEqual(res_sc["leadingHypothesis"], "scale_calibration")

        sess = WorldSession()
        orch = AIOrchestrator(sess)
        env = orch.plan_offline("2 kg projectile launched at 10 m/s at 45 deg")
        out = orch.execute_envelope(env)
        self.assertEqual(out["results"][0]["status"], "succeeded")
        self.assertEqual(out["results"][1]["status"], "succeeded")

        # Parent failure blocks dependent child command
        bad_env = {
            "schema": "rdbg.ai-command.v1", "requestId": "fail1", "summary": "Test failure isolation",
            "commands": [
                {"id": "p1", "action": "world.removeEntity", "params": {"entityId": "nonexistent"}},
                {"id": "c1", "action": "sim.mechanics", "params": {"durationSeconds": 1.0}, "dependsOn": ["p1"]},
            ]
        }
        fout = orch.execute_envelope(bad_env)
        self.assertEqual(fout["results"][0]["status"], "failed")
        self.assertEqual(fout["results"][1]["status"], "blocked")

    def test_live_http_bridge_and_video_upload(self):
        server, _, _ = create_server("127.0.0.1", 0)
        port = server.server_address[1]
        t = threading.Thread(target=server.serve_forever, daemon=True)
        t.start()
        fd, vid_path = tempfile.mkstemp(suffix=".avi")
        os.close(fd)
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health") as r:
                health = json.loads(r.read().decode("utf-8"))
                self.assertEqual(health["status"], "ok")

            # Prompt -> World -> Unreal Adapter
            req = urllib.request.Request(f"http://127.0.0.1:{port}/api/prompt", data=json.dumps({"prompt": "pendulum length 1.5 at 30 deg"}).encode(), headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(req) as r:
                pr = json.loads(r.read().decode("utf-8"))
                self.assertEqual(pr["results"][0]["status"], "succeeded")

            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/world/unreal") as r:
                ue = json.loads(r.read().decode("utf-8"))
                self.assertEqual(ue["schema"], "rdbg.unreal-adapter.v3")

            # Geometric validation over HTTP
            vreq = urllib.request.Request(f"http://127.0.0.1:{port}/api/validate/geometry", data=json.dumps({"reconstructedPoints": [[0,0,0.05],[1,0,0.05]], "referencePoints": [[0,0,0],[1,0,0]], "unit": "m", "calibrated": True}).encode(), headers={"Content-Type": "application/json"}, method="POST")
            with urllib.request.urlopen(vreq) as r:
                vr = json.loads(r.read().decode("utf-8"))
                self.assertAlmostEqual(vr["chamfer"]["chamferDistance"], 0.05, places=9)

            # Real binary video upload over HTTP -> OpenCV MOG2 tracking -> World
            _make_synthetic_video(vid_path, frames=16)
            with open(vid_path, "rb") as vf:
                vbytes = vf.read()
            ureq = urllib.request.Request(f"http://127.0.0.1:{port}/api/reconstruct/video?frame_stride=2", data=vbytes, headers={"X-File-Name": "sample.avi"}, method="POST")
            with urllib.request.urlopen(ureq) as r:
                tr = json.loads(r.read().decode("utf-8"))
                self.assertEqual(tr["frame_count"], 16)
                self.assertGreaterEqual(len(tr["trajectories"]), 1)
        finally:
            server.shutdown()
            server.server_close()
            if os.path.exists(vid_path):
                os.unlink(vid_path)
