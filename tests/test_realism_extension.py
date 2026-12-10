import importlib.util
import json
import math
import unittest
from pathlib import Path

import cv2
import numpy as np

from reality_engine.discovery import discover_dynamics
from reality_engine.multiview import estimate_relative_views
from reality_engine.solvers.contact import simulate_contact
from reality_engine.world import normalize_world, build_world_template


def sphere(name, position, velocity=(0,0,0), mass=1, restitution=1):
    return {"id":name,"geometry":{"type":"sphere","radius":.15},"pose":{"position":position},
            "dynamics":{"mass":mass,"velocity":velocity},
            "material":{"restitution":restitution,"friction":0}}


@unittest.skipUnless(importlib.util.find_spec("panda3d"),"Optional Panda3D Bullet dependency")
class SolidContact(unittest.TestCase):
    def test_no_floor_and_requested_ground_bounce(self):
        empty=build_world_template("empty_grid")
        self.assertEqual(empty["entities"],[])
        ball=sphere("ball",[0,1,0])
        empty["entities"]=[ball]
        self.assertAlmostEqual(simulate_contact(normalize_world(empty),1)["rows"][-1][2],1-9.80665/2,delta=.03)
        floor={"id":"plane","isStatic":True,"geometry":{"type":"plane","normal":[0,1,0]},
               "material":{"restitution":1,"friction":0}}
        for coefficient in (0,.5,1):
            ball["dynamics"]["restitutionOverride"]=coefficient
            world=normalize_world({"entities":[ball,floor]})
            rows=simulate_contact(world,.7,.001)["rows"]
            rebound=max(row[5] for row in rows)
            self.assertGreaterEqual(min(row[2] for row in rows),.12)
            self.assertAlmostEqual(rebound,coefficient*math.sqrt(2*9.80665*.85),delta=.23)

    def test_head_on_contact_conserves_momentum_and_resting_box(self):
        a=sphere("a",[-.4,1,0],[1,0,0],1)
        b=sphere("b",[.4,1,0],[-.5,0,0],2)
        result=simulate_contact(normalize_world({"environment":{"gravity":[0,0,0]},"entities":[a,b]}),1,.0005)
        first,second=result["temporalStates"][-1]["entities"]
        self.assertAlmostEqual(first["velocity"][0]+2*second["velocity"][0],0,delta=.015)
        self.assertAlmostEqual(first["velocity"][0],-1,delta=.12)
        lower={"id":"platform","isStatic":True,"geometry":{"type":"box","size":[2,.2,2]},
               "pose":{"position":[0,.1,0]},"material":{"restitution":0,"friction":.5}}
        upper={"id":"block","geometry":{"type":"box","size":[.4,.4,.4]},"pose":{"position":[0,.8,0]},
               "dynamics":{"mass":1},"material":{"restitution":0,"friction":.5}}
        end=simulate_contact(normalize_world({"entities":[lower,upper]}),2,.002)["rows"][-1]
        self.assertAlmostEqual(end[2],.4,delta=.02)
        self.assertAlmostEqual(end[5],0,delta=.03)

    def test_authored_air_drag_reaches_independent_terminal_velocity(self):
        drop=sphere("drop",[0,30,0])
        drop["dynamics"].update(dragCoefficient=.8,referenceAreaM2=.6)
        world=normalize_world({"environment":{"gravity":[0,-3,0],"airDensityKgM3":1.2},"entities":[drop]})
        actual=simulate_contact(world,9,.006)["rows"][-1][5]
        expected=-math.sqrt(2*3/(1.2*.8*.6))
        self.assertAlmostEqual(actual,expected,delta=.02)


class EvidenceExtension(unittest.TestCase):
    def test_pose_recovery_does_not_invent_a_metric_baseline(self):
        folder=Path(__file__).resolve().parents[1]/"verification"/"evidence"
        if not folder.is_dir():
            self.skipTest("Generate evidence with scripts/generate_integration_evidence.py --output verification")
        calibration=json.loads((folder/"calibration.json").read_text())["views"][:2]
        images=[cv2.imread(str(folder/item["name"]),cv2.IMREAD_GRAYSCALE) for item in calibration]
        inputs=[{"intrinsics":item["intrinsics"],"distortion":item["distortion"]} for item in calibration]
        relative=estimate_relative_views(images,inputs)
        self.assertEqual(relative["scaleStatus"],"unknown")
        self.assertNotIn("points",relative)
        baseline=float(np.linalg.norm(calibration[1]["centerM"]))
        result=estimate_relative_views(images,inputs,baseline)
        self.assertGreater(result["relativePoseInliers"],50)
        z=-np.asarray(result["points"])[:,2]
        self.assertLess(np.median(np.min(abs(z[:,None]-[5,3.1,3.8]),axis=1)),.75)

    def test_discovery_from_unlabeled_sensor_observations(self):
        t=np.linspace(0,3,151)
        # Law withheld from the discovery routine: x' = -1.17*x.
        value=1.62*np.exp(-1.17*t)
        result=discover_dynamics({"pairs":np.column_stack((t,value)).tolist(),"unit":"V","noiseScale":.001},{})
        self.assertEqual(result["decision"],"supported empirical candidate")
        self.assertAlmostEqual(result["candidate"]["terms"]["u"],-1.17,delta=.015)
        self.assertLess(result["candidate"]["holdoutRMSE"],.001)
