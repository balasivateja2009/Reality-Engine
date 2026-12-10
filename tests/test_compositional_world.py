import copy
import json
import math
import unittest

from reality_engine.ai_orchestrator import AIOrchestrator
from reality_engine.composition import prepare_composition
from reality_engine.world import WorldSession


class TestCompositionalWorld(unittest.TestCase):
    def setUp(self):
        self.session = WorldSession()

    def test_provider_contract_builds_and_runs_non_template_assemblies(self):
        for radius, voltage in ((.087, 7.2), (.126, 11.4)):
            with self.subTest(radius=radius, voltage=voltage):
                def adapter(contract, context):
                    self.assertIn("world.compose", contract)
                    self.assertIn("variable-volume", json.loads(context)["objective"])
                    return {
                        "schema": "rdbg.ai-command.v1", "requestId": "variable", "summary": "Combined rig",
                        "assumptions": ["Solid aluminum ring with spatially uniform temperature."],
                        "commands": [
                            {"id": "assemble", "action": "world.compose", "params": {"upsert": {
                                "entities": [
                                    {"id": "rail", "isStatic": True, "geometry": {"type": "box", "size": [1, .08, .2]},
                                     "pose": {"position": [5, .8, 0]}},
                                    {"id": "ring", "parentId": "rail", "geometry": {"type": "torus", "majorRadius": radius, "minorRadius": .019},
                                     "pose": {"position": [5, 1.4, 0]}, "material": {"preset": "aluminum"}},
                                ],
                                "constraints": [{"id": "return", "type": "spring", "bodyA": "rail", "bodyB": "ring",
                                                 "stiffness": 39, "restLength": .6, "damping": .2}],
                                "circuits": [{"id": "sense", "components": [
                                    {"id": "supply", "type": "V", "n1": "supply", "n2": "0", "value": voltage},
                                    {"id": "upper", "type": "R", "n1": "supply", "n2": "sense", "value": 370},
                                    {"id": "lower", "type": "R", "n1": "sense", "n2": "0", "value": 610},
                                ]}],
                                "experiments": [
                                    {"id": "read", "model": "circuitDC", "circuitId": "sense"},
                                    {"id": "cooling", "model": "thermalLumped", "entityId": "ring",
                                     "params": {"initialTempK": 323, "convectionH": 9, "durationSeconds": 2}},
                                ],
                            }}},
                            {"id": "solve", "action": "world.runExperiment", "params": {"experimentId": "read"},
                             "dependsOn": ["assemble"]},
                        ],
                    }

                session = WorldSession()
                engine = AIOrchestrator(session, {"fixture": adapter})
                plan = engine.plan_with_provider("Create a variable-volume ring with a sensing bridge", "fixture")
                self.assertFalse(any(e["id"] == "ring" for e in session.world["entities"]))
                results = engine.execute_envelope(plan)["results"]
                self.assertEqual([r["status"] for r in results], ["succeeded", "succeeded"], results)
                self.assertAlmostEqual(results[1]["result"]["nodeVoltages"]["sense"], voltage * 610 / 980, places=6)
                ring = next(e for e in session.world["entities"] if e["id"] == "ring")
                self.assertAlmostEqual(ring["dynamics"]["mass"]["value"], 2700 * 2 * math.pi**2 * radius * .019**2)
                self.assertEqual(ring["dynamics"]["mass"]["epistemic"], "inferred")
                thermal = engine._dispatch("world.runExperiment", {"experimentId": "cooling"})
                self.assertTrue(thermal)
                moved, _ = prepare_composition(session.world, {"translateAssemblies": [{"id": "rail", "deltaM": [0, 0, 2]}]})
                self.assertEqual(next(e for e in moved["entities"] if e["id"] == "ring")["pose"]["position"], [5, 1.4, 2])
                self.assertTrue(session.undo())
                self.assertFalse(any(e["id"] == "ring" for e in session.world["entities"]))

    def test_invalid_and_stale_compositions_do_not_mutate_world(self):
        engine = AIOrchestrator(self.session)
        before = copy.deepcopy(self.session.world)
        with self.assertRaisesRegex(ValueError, "cycle"):
            prepare_composition(self.session.world, {"upsert": {"entities": [
                {"id": "pivot_1", "parentId": "bob_1"}, {"id": "bob_1", "parentId": "pivot_1"},
            ]}})
        self.assertEqual(self.session.world, before)
        self.assertFalse(self.session.undo())
        plan = engine.validate_planner_output({
            "schema": "rdbg.ai-command.v1", "requestId": "draft", "summary": "Rename",
            "commands": [{"id": "edit", "action": "world.compose", "params": {"name": "Other rig"}}],
        })
        self.session.set_environment({"gravity": [0, -3.7, 0]})
        with self.assertRaisesRegex(ValueError, "world changed"):
            engine.execute_envelope(plan)
        self.assertEqual(self.session.world["name"], before["name"])

    def test_calibrated_cloud_is_registered_and_retains_original_evidence(self):
        frame = {"id": "rig_cam", "kind": "camera", "unit": "m", "calibrated": True,
                 "origin": [4, 2, 1], "rotation": [[0, 0, 1], [0, 1, 0], [-1, 0, 0]]}
        points = [[0, 0, 1], [2, 0, 1], [1, .3, 1]]
        spec = {"registerPointClouds": [{"id": "registered_rig", "parentId": "pivot_1",
                                         "frame": frame, "points": points}]}
        scene, _ = prepare_composition(self.session.world, spec)
        item = next(entity for entity in scene["entities"] if entity["id"] == "registered_rig")
        self.assertEqual(item["pose"]["position"], [5.0, 2.1, 0.0])
        self.assertEqual(scene["evidence"][-1]["points"], points)
        self.assertIsNone(item["dynamics"]["mass"]["value"])
        frame["calibrated"] = False
        import jsonschema
        with self.assertRaises(jsonschema.ValidationError):
            prepare_composition(self.session.world, spec)
