import math
import unittest

from reality_engine.ai_orchestrator import AIOrchestrator
from reality_engine.composition import compose
from reality_engine.providers import Connection, ProviderError
from reality_engine.solvers.mechanics import simulate_mechanics
from reality_engine.world import WorldSession, build_world_template


def body(key, x, *, parent=None, static=False):
    return {"id": key, "parentId": parent, "isStatic": static,
            "geometry": {"type": "box", "size": [.16, .2, .12]},
            "pose": {"position": [x, 1, 0]}, "dynamics": {"mass": 1}}


class TestAssemblyModels(unittest.TestCase):
    def setUp(self):
        self.session = WorldSession(build_world_template("empty_grid"))
        self.engine = AIOrchestrator(self.session)

    def run_experiment(self, key):
        return self.engine._dispatch("world.runExperiment", {"experimentId": key})

    def test_motor_load_and_three_shaft_transfer(self):
        gears = []
        for key, teeth, x, y in (("a", 16, 0, 1), ("b", 32, .24, 1), ("c", 18, .24, 1.1), ("d", 54, .60, 1.1)):
            e = body(key, x)
            e["pose"]["position"][1] = y
            e["geometry"] = {"type": "spurGear", "teeth": teeth, "moduleM": .01, "widthM": .04}
            gears.append(e)
        create = {"upsert": {
            "entities": gears,
            "constraints": [{"id": key, "type": kind, "bodyA": a, "bodyB": b} for key, kind, a, b in
                            [("m1", "gearMesh", "a", "b"), ("mid", "shaft", "b", "c"), ("m2", "gearMesh", "c", "d")]],
            "experiments": [{"id": "driven", "model": "rotaryDrive", "params": {
                "constraintIds": ["m1", "mid", "m2"], "inputEntityId": "a", "inputDampingNmS": .11,
                "durationSeconds": 5, "motor": {"voltageV": 8, "resistanceOhm": 2, "inductanceH": .04, "constantSI": .2},
            }}],
        }}
        compose(self.session, create)
        run = self.run_experiment("driven")
        self.assertAlmostEqual(run["ratios"]["d"], 1/6)
        final = run["diagnostics"]
        speed = 8*.2/(2*.11+.2**2)
        self.assertAlmostEqual(final["finalInputSpeedRadS"], speed, places=5)
        self.assertAlmostEqual(final["finalCurrentA"], (8-.2*speed)/2, places=5)
        with self.assertRaisesRegex(ValueError, "pitch radii"):
            compose(self.session, {"upsert": {"entities": [{"id": "d", "pose": {"position": [.68, 1.1, 0]}}]}})

    def test_serial_arm_and_repeated_component_prototypes(self):
        compose(self.session, {"upsert": {
            "entities": [body("shoulder", 1), body("elbow", 3, parent="shoulder")],
            "experiments": [{"id": "pose", "model": "serialArm", "params": {"joints": [
                {"entityId": "shoulder", "axis": [0, 0, 1], "pivotM": [0, 1, 0], "angleRad": math.pi/2},
                {"entityId": "elbow", "axis": [0, 0, 1], "pivotM": [2, 1, 0], "angleRad": -math.pi/2},
            ]}}],
        }, "patterns": [{"idPrefix": "mount", "count": 3, "stepM": [.4, 0, 0],
                         "prototype": body("prototype", -3, static=True)}]})
        end = self.run_experiment("pose")["temporalStates"][-1]["entities"]
        for actual, expected in zip(end[1]["position"], [1, 3, 0]):
            self.assertAlmostEqual(actual, expected)
        self.assertNotIn("force", end[1])
        mounts = [e for e in self.session.world["entities"] if e["id"].startswith("mount_")]
        self.assertEqual(len(mounts), 3)
        self.assertAlmostEqual(mounts[-1]["pose"]["position"][0], -2.2)

    def test_asymmetric_two_lens_path(self):
        compose(self.session, {"upsert": {"opticalElements": [
            {"id": "lamp", "type": "source", "x": 0, "y": .07},
            {"id": "collect", "type": "thin_lens", "x": .3, "focalLengthM": .29},
            {"id": "spread", "type": "thin_lens", "x": .68, "focalLengthM": -.56},
            {"id": "sensor", "type": "screen", "x": 1.1, "heightM": .5},
        ], "experiments": [{"id": "project", "model": "opticalBench", "params": {"rayFanAnglesDeg": [0]}}]}})
        result = self.run_experiment("project")
        path = result["rays"][0]["pointsXY"]
        slope = -.07/.29
        second_height = .07+(.68-.3)*slope
        slope -= second_height/-.56
        self.assertAlmostEqual(path[-1][1], second_height+(1.1-.68)*slope)

    def test_two_coupled_oscillators_antiphase_mode(self):
        self.session.set_environment({"gravity": [0, 0, 0], "airDensityKgM3": 0})
        self.session.set_physical_law({"enableBodyCollisions": False})
        compose(self.session, {"upsert": {
            "entities": [body("anchorL", 0, static=True), body("left", 1.04),
                         body("right", 1.96), body("anchorR", 3, static=True)],
            "constraints": [{"id": name, "type": "spring", "bodyA": a, "bodyB": b, "stiffness": k, "restLength": 1}
                            for name, a, b, k in [("leftK", "anchorL", "left", 12), ("middleK", "left", "right", 6),
                                                  ("rightK", "right", "anchorR", 12)]],
        }})
        solved = simulate_mechanics(self.session.world, duration_seconds=.4, step_seconds=.001)
        end = {e["id"]: e["position"][0] for e in solved["temporalStates"][-1]["entities"]}
        predicted = .04*math.cos(math.sqrt(24)*.4)
        self.assertAlmostEqual(end["left"]-1, predicted, places=6)
        self.assertAlmostEqual(end["right"]-2, -predicted, places=6)

    def test_provider_rejects_nonlocal_endpoints_and_header_injection(self):
        for endpoint in ("http://192.0.2.2:11434", "http://localhost:11434/api", "http://localhost@192.0.2.2"):
            with self.subTest(endpoint=endpoint), self.assertRaises(ProviderError):
                Connection("ollama", {"endpoint": endpoint})
        with self.assertRaises(ProviderError):
            Connection("openai", {"apiKey": "test-key\r\nInjected: value"})
