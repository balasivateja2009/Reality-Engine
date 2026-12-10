import math
import unittest
import numpy as np
from reality_engine.creation import create_world_from_prompt, modify_world_from_prompt
from reality_engine.equations import symbolic_analyze, solve_ode_system, fit_nonlinear_model
from reality_engine.solvers import (
    simulate_mechanics, solve_circuit_dc, solve_circuit_ac, solve_circuit_transient,
    solve_heat_1d, solve_wave_1d, solve_optics_snell, solve_thin_lens, compute_coulomb_field, solve_lorentz_motion
)
from reality_engine.world import WorldSession

class TestSolversAndEquations(unittest.TestCase):
    def test_free_fall_and_harmonic_oscillator_benchmarks(self):
        g = 9.80665
        w = {"name": "Fall", "environment": {"gravity": [0, -g, 0]}, "entities": [{"id": "b", "pose": {"position": [0, 20, 0]}, "dynamics": {"mass": 2.0, "velocity": [3.0, 4.0, 0.0]}}]}
        sim = simulate_mechanics(w, duration_seconds=1.5, step_seconds=0.005)
        t, x, y = sim["rows"][-1][0], sim["rows"][-1][1], sim["rows"][-1][2]
        self.assertAlmostEqual(x, 3.0 * t, places=6)
        self.assertAlmostEqual(y, 20.0 + 4.0 * t - 0.5 * g * t * t, places=5)
        self.assertLess(sim["diagnostics"]["maxEnergyDriftJ"], 1e-5)

        osc = create_world_from_prompt("A 1 kg mass on a spring with stiffness 16 N/m stretched by 1 m")
        sim_osc = simulate_mechanics(osc, duration_seconds=math.pi / 2.0, step_seconds=0.002)
        self.assertAlmostEqual(sim_osc["rows"][-1][1], math.cos(4.0 * sim_osc["rows"][-1][0]), places=3)
        self.assertLess(sim_osc["diagnostics"]["maxEnergyDriftJ"], 1e-4)

    def test_incremental_world_modification(self):
        sess = WorldSession(create_world_from_prompt("projectile launched at 10 m/s at 45 deg"))
        mod = modify_world_from_prompt(sess, "set moon gravity and add a 3 kg box at height 4")
        self.assertAlmostEqual(sess.world["environment"]["gravity"][1], -1.62, places=6)
        self.assertGreaterEqual(len(mod["changes"]), 2)

    def test_circuit_dc_diode_ac_and_transient(self):
        div = solve_circuit_dc([{"id": "V1", "type": "V", "n1": "in", "n2": "0", "value": 12}, {"id": "R1", "type": "R", "n1": "in", "n2": "out", "value": 2000}, {"id": "R2", "type": "R", "n1": "out", "n2": "0", "value": 1000}])
        self.assertAlmostEqual(div["nodeVoltages"]["out"], 4.0, places=9)
        self.assertLess(div["kclMaxResidualAmps"], 1e-10)

        diode = solve_circuit_dc([{"id": "V1", "type": "V", "n1": "in", "n2": "0", "value": 5}, {"id": "R1", "type": "R", "n1": "in", "n2": "a", "value": 1000}, {"id": "D1", "type": "D", "n1": "a", "n2": "0", "Is": 1e-12, "n": 1.0, "Vt": 0.02585}])
        self.assertTrue(0.5 < diode["nodeVoltages"]["a"] < 0.7)
        self.assertLess(diode["kclMaxResidualAmps"], 1e-7)

        R, C = 1000.0, 1e-6
        fc = 1.0 / (2.0 * math.pi * R * C)
        ac = solve_circuit_ac([{"id": "V1", "type": "V", "n1": "in", "n2": "0", "ac": 1}, {"id": "R1", "type": "R", "n1": "in", "n2": "out", "value": R}, {"id": "C1", "type": "C", "n1": "out", "n2": "0", "value": C}], [fc])
        self.assertAlmostEqual(ac["nodes"]["out"][0]["magnitudeV"], math.sqrt(0.5), places=5)
        self.assertAlmostEqual(ac["nodes"]["out"][0]["phaseDeg"], -45.0, places=3)

        tau = R * C
        tr = solve_circuit_transient([{"id": "V1", "type": "V", "n1": "in", "n2": "0", "value": 5.0, "waveform": "step"}, {"id": "R1", "type": "R", "n1": "in", "n2": "out", "value": R}, {"id": "C1", "type": "C", "n1": "out", "n2": "0", "value": C}], duration_seconds=tau, step_seconds=tau / 100.0)
        idx = tr["columns"].index("V_out_V")
        self.assertAlmostEqual(tr["rows"][-1][idx], 5.0 * (1.0 - math.exp(-1.0)), places=1)

    def test_multiphysics_and_equations(self):
        # 1D Heat PDE vs analytical sin(pi*x)*exp(-alpha*pi^2*t)
        x = np.linspace(0, 1, 41)
        alpha, T = 0.05, 0.2
        heat = solve_heat_1d(1.0, alpha, T, np.sin(math.pi * x), 0.0, 0.0, steps=100)
        u_num = np.array(heat["frames"][-1]["temperatureK"])
        u_exact = np.sin(math.pi * x) * math.exp(-alpha * math.pi ** 2 * T)
        self.assertLess(float(np.max(np.abs(u_num - u_exact))), 5e-3)

        # 1D Wave PDE CFL rejection + valid standing wave
        with self.assertRaises(ValueError):
            solve_wave_1d(1.0, 10.0, 1.0, np.sin(math.pi * x), steps=5)
        wave = solve_wave_1d(1.0, 1.0, 1.0, np.sin(math.pi * x), steps=200)
        self.assertLess(float(np.max(np.abs(np.array(wave["frames"][-1]["displacement"]) + np.sin(math.pi * x)))), 2e-2)

        # Optics & EM
        sn = solve_optics_snell(1.0, 1.5, 30.0)
        self.assertAlmostEqual(math.sin(math.radians(sn["refractedAngleDeg"])), math.sin(math.radians(30.0)) / 1.5, places=9)
        tir = solve_optics_snell(1.5, 1.0, 60.0)
        self.assertTrue(tir["totalInternalReflection"])
        lens = solve_thin_lens(0.1, 0.3)
        self.assertAlmostEqual(lens["imageDistanceMeters"], 0.15, places=9)
        em = compute_coulomb_field([{"chargeC": 1e-6, "positionM": [0, 0, 0]}], [1, 0, 0])
        self.assertAlmostEqual(em["potentialV"], 8987.5517923, places=3)
        lor = solve_lorentz_motion(1.0, 1.0, [0, 0, 0], [1, 0, 0], [0, 0, 0], [0, 0, 1], duration_s=2 * math.pi, samples=101)
        # Cyclotron orbit returns to origin after 2*pi
        self.assertAlmostEqual(lor["rows"][-1][1], 0.0, places=4)
        self.assertAlmostEqual(lor["rows"][-1][2], 0.0, places=4)

        # Symbolic + ODE + Fit
        sym = symbolic_analyze("sin(x^2)", variable="x", evaluate_at={"x": 1.0})
        self.assertAlmostEqual(sym["derivativeValue"], 2.0 * math.cos(1.0), places=9)
        ode = solve_ode_system(["y1", "-y0"], [1.0, 0.0], [0.0, math.pi], samples=51)
        self.assertAlmostEqual(ode["rows"][-1][1], -1.0, places=5)
        xs = np.linspace(0, 5, 30)
        fit = fit_nonlinear_model("a*exp(-b*x) + c", np.column_stack([xs, 2.5 * np.exp(-0.6 * xs) + 1.2]), {"a": 1.0, "b": 0.2, "c": 0.5})
        self.assertAlmostEqual(fit["parameters"]["b"], 0.6, places=3)
        with self.assertRaises(ValueError):
            symbolic_analyze("__import__('os').system('echo hi')", variable="x")
