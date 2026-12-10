import math
import unittest
from reality_engine.quantities import convert_unit, make_quantity, transform_points_3d
from reality_engine.world import WorldSession, export_unreal_adapter

class TestQuantitiesAndWorld(unittest.TestCase):
    def test_si_and_affine_unit_conversions(self):
        self.assertAlmostEqual(convert_unit(250.0, "cm", "m"), 2.5, places=12)
        self.assertAlmostEqual(convert_unit(100.0, "degC", "K"), 373.15, places=9)
        self.assertAlmostEqual(convert_unit(32.0, "degF", "degC"), 0.0, places=9)
        self.assertAlmostEqual(convert_unit(36.0, "km/hr", "m/s"), 10.0, places=9)
        self.assertAlmostEqual(convert_unit(1.0, "atm", "Pa"), 101325.0, places=6)

    def test_unit_rejections(self):
        with self.assertRaises(ValueError): convert_unit(10.0, "m", "s")
        with self.assertRaises(ValueError): convert_unit(100.0, "px", "m")
        with self.assertRaises(ValueError): convert_unit(5.0, "unknown", "m")

    def test_calibrated_3d_frame_transform_and_uncalibrated_rejection(self):
        world = {"id": "world", "kind": "world", "calibrated": True, "unit": "m", "origin": [0, 0, 0], "rotation": [[1,0,0],[0,1,0],[0,0,1]]}
        rig = {"id": "rig", "kind": "body", "calibrated": True, "unit": "m", "origin": [2, -1, 0.5], "rotation": [[0,-1,0],[1,0,0],[0,0,1]]}
        res = transform_points_3d([[1, 0, 0]], rig, world)
        self.assertAlmostEqual(res["points"][0][0], 2.0, places=9)
        self.assertAlmostEqual(res["points"][0][1], 0.0, places=9)
        self.assertAlmostEqual(res["points"][0][2], 0.5, places=9)
        back = transform_points_3d(res["points"], world, rig)
        self.assertAlmostEqual(back["points"][0][0], 1.0, places=9)
        with self.assertRaises(ValueError):
            transform_points_3d([[1, 0, 0]], {**rig, "calibrated": False}, world)

    def test_world_session_undo_redo_and_unreal_adapter(self):
        sess = WorldSession({"name": "Base"})
        e = sess.add_entity({"id": "b1", "name": "Ball", "pose": {"position": [1.0, 2.0, 3.0]}, "dynamics": {"mass": 2.5}})
        self.assertEqual(len(sess.world["entities"]), 1)
        ue = export_unreal_adapter(sess.world)
        # Right-handed Y-up meters (1, 2, 3) -> Unreal left-handed Z-up cm (100, -300, 200)
        self.assertEqual(ue["actors"][0]["locationCm"], [100.0, -300.0, 200.0])
        self.assertTrue(sess.undo())
        self.assertEqual(len(sess.world["entities"]), 0)
        self.assertTrue(sess.redo())
        self.assertEqual(len(sess.world["entities"]), 1)
        q = make_quantity(None, "kg", epistemic="unknown")
        self.assertEqual(q["epistemic"], "unknown")
        self.assertIsNone(q["value"])
