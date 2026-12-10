"""End-to-End Acceptance Tests for Reality Engine 12.0 (Master Specification Section 66 Scenarios A–H
plus new multiphysics, rigid-body collisions, N-body gravity, multi-region buoyancy, custom force laws,
optical bench ray tracing, virtual instruments, branching, and persistence)."""
import json
import math
import os
import tempfile
import threading
import unittest
import urllib.request
import numpy as np

from reality_engine.ai_orchestrator import AIOrchestrator
from reality_engine.creation import create_world_from_prompt, modify_world_from_prompt
from reality_engine.debugger import compare_world_observation
from reality_engine.instruments import sample_instrument, export_samples_csv
from reality_engine.persistence import WorldRepository
from reality_engine.reconstruction import reconstruct_stereo, reconstruction_to_world
from reality_engine.server import create_server
from reality_engine.solvers import (
    simulate_mechanics, compare_experiment_branches,
    solve_circuit_dc, solve_thermal_lumped, solve_ideal_gas, solve_fluid_statics, trace_optical_bench
)
from reality_engine.world import WORLD_TEMPLATES, WorldSession, build_world_template, migrate_v2_to_v3


class TestAcceptanceScenariosV12(unittest.TestCase):
    def test_scenario_a_mechanical_pendulum_and_instruments(self):
        sess = WorldSession(create_world_from_prompt("pendulum length 1.5 m mass 2 kg at 15 deg"))
        bob = next(e for e in sess.world["entities"] if e["kind"] == "pendulum")
        sess.update_entity(bob["id"], {"dynamics": {"mass": 3.0}})
        inst = sess.add_instrument({"type": "accelerometer", "targetEntityId": bob["id"]})
        e_mon = sess.add_instrument({"type": "energy_monitor"})
        sim = simulate_mechanics(sess.world, duration_seconds=2.5, step_seconds=0.005)
        # Small-angle period T = 2*pi*sqrt(L/g) ~ 2.457s -> after 2.457s returns near start
        self.assertLess(sim["diagnostics"]["maxEnergyDriftJ"], 1e-3)
        acc_reading = sample_instrument(inst, sess.world, sim)
        en_reading = sample_instrument(e_mon, sess.world, sim)
        self.assertEqual(acc_reading["unit"], "m/s^2")
        self.assertGreater(len(acc_reading["samples"]), 10)
        csv_txt = export_samples_csv(en_reading["columns"], en_reading["samples"][:5])
        self.assertIn("time_s,ke_J,pe_J,total_J", csv_txt)

    def test_scenario_b_environmental_branching_and_comparison(self):
        sess = WorldSession(create_world_from_prompt("projectile launched at 10 m/s at 45 deg"))
        sess.create_branch("Lunar", env_patch={"gravity": [0.0, -1.62, 0.0]})
        sess.create_branch("ZeroG", env_patch={"gravity": [0.0, 0.0, 0.0]})
        cmp = compare_experiment_branches(sess.world, duration_seconds=1.5, step_seconds=0.01)
        self.assertIn("Lunar", cmp["branches"])
        self.assertIn("ZeroG", cmp["branches"])
        self.assertGreater(cmp["branches"]["Lunar"]["maxPositionDifferenceMeters"], 1.0)
        self.assertGreater(cmp["branches"]["ZeroG"]["maxPositionDifferenceMeters"], cmp["branches"]["Lunar"]["maxPositionDifferenceMeters"])

    def test_scenario_c_electrical_lab_and_virtual_instruments(self):
        sess = WorldSession(build_world_template("electrical_lab"))
        vm = next(i for i in sess.world["instruments"] if i["type"] == "voltmeter")
        osc = next(i for i in sess.world["instruments"] if i["type"] == "oscilloscope")
        v_read = sample_instrument(vm, sess.world)
        self.assertAlmostEqual(v_read["value"], 5.0, places=3)  # Capacitor open at DC -> V_out = 5V
        osc_read = sample_instrument(osc, sess.world)
        self.assertEqual(osc_read["unit"], "V")
        self.assertGreater(len(osc_read["samples"]), 20)

    def test_scenario_d_optical_bench_and_photodetector(self):
        sess = WorldSession(build_world_template("optical_lab"))
        tr = trace_optical_bench(sess.world["opticalElements"])
        # Source at x=-1.2, lens at x=-0.3 -> d_o = 0.9m, f=0.4m -> d_i = 1/(2.5 - 1.1111) = 0.72m
        self.assertAlmostEqual(tr["firstLensAnalytical"]["imageDistanceMeters"], 0.72, places=6)
        det = sess.world["instruments"][0]
        read = sample_instrument(det, sess.world)
        self.assertEqual(read["hitCount"], 3)

    def test_scenario_e_calibrated_reconstruction_into_v3_world(self):
        rng = np.random.default_rng(7)
        L = rng.integers(0, 255, size=(40, 80), dtype=np.uint8)
        R = np.zeros_like(L)
        R[:, :-5] = L[:, 5:]
        cal = {"schema": "rdbg.rectified-stereo.v1", "rectified": True, "fx": 100.0, "fy": 100.0, "cx": 40.0, "cy": 20.0, "baselineMeters": 0.1}
        st = reconstruct_stereo(L, R, cal, max_disparity=10, stride=4)
        wres = reconstruction_to_world(st["points"], calibrated=True, name="Stereo Bench")
        self.assertEqual(wres["world"]["schema"], "rdbg.scene.v3")
        self.assertEqual(wres["world"]["entities"][0]["epistemic"], "measured")
        self.assertEqual(wres["world"]["entities"][0]["dynamics"]["mass"]["epistemic"], "unknown")

    def test_scenario_f_reality_debugger_world_comparison(self):
        w = {"name": "Drop", "entities": [{"id": "b", "pose": {"position": [0, 10, 0]}, "dynamics": {"mass": 1.0, "velocity": [0, 0, 0]}}]}
        ts = np.linspace(0, 1.0, 12)
        obs = [[float(t), float(10.0 - 0.5 * 9.80665 * t * t + 0.6)] for t in ts]
        res = compare_world_observation(w, obs, duration_seconds=1.0, step_seconds=0.01, axis="y")
        self.assertEqual(res["diagnosis"]["leadingHypothesis"], "constant_offset")

    def test_scenario_g_general_ai_multi_pendulum_and_selection_edits(self):
        sess = WorldSession()
        orch = AIOrchestrator(sess)
        out1 = orch.execute_envelope(orch.plan_offline("Create a laboratory containing three different pendulums"))
        self.assertEqual(out1["results"][0]["status"], "succeeded")
        bobs = [e for e in sess.world["entities"] if e["kind"] == "pendulum"]
        self.assertEqual(len(bobs), 3)
        sess.selected_ids = [bobs[1]["id"]]
        m_before = bobs[1]["dynamics"]["mass"]["value"]
        out2 = orch.execute_envelope(orch.plan_offline("double its mass and attach an accelerometer"))
        self.assertEqual(out2["results"][0]["status"], "succeeded")
        bob1_after = next(e for e in sess.world["entities"] if e["id"] == bobs[1]["id"])
        self.assertAlmostEqual(bob1_after["dynamics"]["mass"]["value"], m_before * 2.0, places=6)
        self.assertTrue(any(i["type"] == "accelerometer" for i in sess.world["instruments"]))

    def test_scenario_h_persistence_save_load_and_v2_migration(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = WorldRepository(tmp)
            w = build_world_template("modern_lab")
            saved = repo.save_world(w, filename="lab_run_1")
            with self.assertRaises(FileExistsError):
                repo.save_world(w, filename="lab_run_1", overwrite=False)
            loaded = repo.load_world(saved["filename"])
            self.assertEqual(loaded["id"], w["id"])
            self.assertEqual(len(loaded["entities"]), len(w["entities"]))
            self.assertEqual(len(repo.list_worlds()), 1)

            # Verify v2 -> v3 schema migration
            v2_legacy = {"schema": "rdbg.scene.v2", "id": "old1", "name": "Legacy", "entities": [], "constraints": []}
            v3 = migrate_v2_to_v3(v2_legacy)
            self.assertEqual(v3["schema"], "rdbg.scene.v3")
            self.assertIn("atmosphereVisuals", v3)

    def test_rigid_body_collisions_rotation_nbody_buoyancy_and_custom_forces(self):
        # 1. Elastic head-on collision of equal masses exchanges velocities & conserves momentum/energy
        w_col = {
            "name": "Collision", "environment": {"gravity": [0, 0, 0]},
            "entities": [
                {"id": "a", "geometry": {"type": "sphere", "radius": 0.2}, "pose": {"position": [-0.6, 0, 0]}, "dynamics": {"mass": 1.0, "velocity": [2.0, 0, 0]}, "material": {"restitution": 1.0}},
                {"id": "b", "geometry": {"type": "sphere", "radius": 0.2}, "pose": {"position": [0.0, 0, 0]}, "dynamics": {"mass": 1.0, "velocity": [0.0, 0, 0]}, "material": {"restitution": 1.0}},
            ],
        }
        sc = simulate_mechanics(w_col, duration_seconds=0.5, step_seconds=0.002)
        self.assertGreaterEqual(sc["diagnostics"]["bodyCollisions"], 1)
        end_ents = {e["id"]: e for e in sc["temporalStates"][-1]["entities"]}
        self.assertAlmostEqual(end_ents["a"]["velocity"][0], 0.0, places=2)
        self.assertAlmostEqual(end_ents["b"]["velocity"][0], 2.0, places=2)

        # 2. Constant torque rotational acceleration: alpha = tau / I -> omega(t) = alpha * t
        w_rot = {
            "name": "Spin", "environment": {"gravity": [0, 0, 0]},
            "entities": [{"id": "wheel", "geometry": {"type": "sphere", "radius": 0.5}, "dynamics": {"mass": 2.0, "appliedTorque": [0, 0, 0.4]}}],
        }
        sr = simulate_mechanics(w_rot, duration_seconds=1.0, step_seconds=0.01)
        # Solid sphere I = 0.4 * m * r^2 = 0.4 * 2 * 0.25 = 0.2 -> alpha = 0.4 / 0.2 = 2.0 rad/s^2
        self.assertAlmostEqual(sr["temporalStates"][-1]["entities"][0]["angularVelocity"][2], 2.0, places=3)

        # 3. N-body space template conserves energy during orbit
        sp_w = build_world_template("space")
        ss = simulate_mechanics(sp_w, duration_seconds=2.0, step_seconds=0.005)
        self.assertLess(ss["diagnostics"]["maxEnergyDriftJ"], 1e-2)

        # 4. Custom AST hypothetical restoring force F_x = -9 * x on m=1 -> cos(3t)
        w_cf = {
            "name": "Hypothetical Force", "environment": {"gravity": [0, 0, 0]},
            "physicalLaws": {"mode": "hypothetical", "customForceExpressions": [{"name": "CustomHooke", "fx": "-9*x", "fy": "0", "fz": "0"}]},
            "entities": [{"id": "p", "pose": {"position": [1.0, 0.0, 0.0]}, "dynamics": {"mass": 1.0, "velocity": [0, 0, 0]}}],
        }
        scf = simulate_mechanics(w_cf, duration_seconds=math.pi / 3.0, step_seconds=0.002)
        self.assertEqual(scf["physicalLawMode"], "hypothetical")
        self.assertAlmostEqual(scf["rows"][-1][1], -1.0, places=3)

        # 5. Fluid statics, buoyancy, lumped thermal cooling & ideal gas
        fl = solve_fluid_statics(1000.0, 10.0, submerged_volume_m3=0.01, object_mass_kg=5.0)
        self.assertEqual(fl["buoyancyState"], "floats/rises")
        self.assertAlmostEqual(fl["gaugePressurePa"], 98066.5, places=3)
        th = solve_thermal_lumped(1.0, 1000.0, 400.0, 300.0, 0.5, convection_h_w_m2_k=20.0, duration_s=100.0)
        # Analytical Newton cooling T(t) = 300 + 100 * exp(-h*A*t / (m*c)) = 300 + 100 * exp(-1)
        self.assertAlmostEqual(th["finalTemperatureK"], 300.0 + 100.0 * math.exp(-1.0), places=2)
        ig = solve_ideal_gas(volume_m3=0.022414, moles=1.0, temperature_k=273.15)
        self.assertAlmostEqual(ig["pressurePa"], 101325.0, delta=20.0)

    def test_all_nine_world_templates_and_http_preview_serving(self):
        for tpl in WORLD_TEMPLATES:
            if tpl == "custom":
                continue
            w = build_world_template(tpl)
            self.assertEqual(w["schema"], "rdbg.scene.v3")

        with tempfile.TemporaryDirectory() as tmp:
            server, _, _ = create_server("127.0.0.1", 0, storage_dir=tmp)
            port = server.server_address[1]
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/") as r:
                    html = r.read().decode("utf-8")
                    self.assertIn("webgl2", html)
                req = urllib.request.Request(f"http://127.0.0.1:{port}/api/world/template", data=json.dumps({"template": "optical_lab"}).encode(), headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(req) as r:
                    self.assertEqual(json.loads(r.read().decode())["world"]["template"], "optical_lab")
                oreq = urllib.request.Request(f"http://127.0.0.1:{port}/api/optics/trace", data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(oreq) as r:
                    self.assertAlmostEqual(json.loads(r.read().decode())["firstLensAnalytical"]["imageDistanceMeters"], 0.72, places=6)
                sreq = urllib.request.Request(f"http://127.0.0.1:{port}/api/worlds/save", data=json.dumps({"filename": "bench_saved"}).encode(), headers={"Content-Type": "application/json"}, method="POST")
                with urllib.request.urlopen(sreq) as r:
                    self.assertEqual(json.loads(r.read().decode())["filename"], "bench_saved.rdbg.json")
            finally:
                server.shutdown()
                server.server_close()
