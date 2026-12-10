"""Generated evidence enters through the public application interfaces."""
import json
import copy
import tempfile
import unittest
from pathlib import Path
from urllib.request import Request, urlopen

import numpy as np

from scripts.generate_integration_evidence import recordings, scene
from reality_engine.journal import audit_studies
from tests import test_programmable_world


class TestFinalIntegration(unittest.TestCase):
    setUp=test_programmable_world.TestProgrammableWorld.setUp
    call=test_programmable_world.TestProgrammableWorld.call
    world=test_programmable_world.TestProgrammableWorld.world
    start=test_programmable_world.TestProgrammableWorld.start
    settled=test_programmable_world.TestProgrammableWorld.settled

    @classmethod
    def setUpClass(cls):
        folder=tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.inputs=Path(folder.name)/"evidence"
        cls.truth=Path(folder.name)/"ground-truth"
        cls.inputs.mkdir()
        cls.truth.mkdir()
        rng=np.random.default_rng(37581)
        scene(cls.inputs,cls.truth,rng)
        recordings(cls.inputs,cls.truth,rng)

    def upload(self, filename, mime, endpoint="evidence/attach"):
        request=Request(self.base+"/api/"+endpoint,data=(self.inputs/filename).read_bytes(),
                        headers={"Content-Type":mime,"X-File-Name":filename})
        with urlopen(request,timeout=15) as reply:
            return json.load(reply)

    def test_multiview_metric_depth_provenance_and_rejection(self):
        cameras=json.loads((self.inputs/"calibration.json").read_text())["views"]
        sources=[self.upload(item["name"],"image/png")["evidence"] for item in cameras]
        views=[{**item,"evidenceId":asset["id"]} for item,asset in zip(cameras,sources)]
        before=self.world()
        self.call("evidence/multiview",{"views":[{**item,"centerM":[0,0,0]} for item in views]},400)
        self.assertEqual(self.world(),before)
        output=self.call("evidence/multiview",{"views":views},201)
        self.assertGreater(output["result"]["tracksInThreeOrMoreViews"],75)
        self.assertLess(output["result"]["medianReprojectionPx"],.7)
        node=next(item for item in self.world()["entities"] if item["id"]==output["entityId"])
        self.assertEqual([item["sourceDigest"] for item in node["provenance"]["sourceImages"]],
                         [item["sourceDigest"] for item in sources])
        depths=json.loads((self.truth/"scene.json").read_text())["visiblePlaneDepthsM"]
        z=np.asarray(node["geometry"]["vertices"])[:,2]+node["pose"]["position"][2]
        errors=np.min(np.abs(z[:,None]-depths),axis=1)
        self.assertGreater(len(z),350)
        self.assertLess(float(np.median(errors)),.06)
        self.assertLess(float(np.quantile(errors,.9)),.18)
        self.assertEqual(self.call("world/undo",{})["world"],before)

    def test_video_tracking_refuses_unscaled_and_stabilizes_translation(self):
        track_endpoint="reconstruct/video?load_world=0&record_study=1&check_camera=1"
        self.upload("fixed-camera.avi","video/x-msvideo")
        pixels=self.upload("fixed-camera.avi","video/x-msvideo",track_endpoint)
        track=max(pixels["trajectories"],key=lambda item:len(item["points"]))
        self.call("evidence/place-track",{"studyId":pixels["studyId"],"trackId":track["track_id"]},400)
        metric=self.upload("fixed-camera.avi","video/x-msvideo",track_endpoint+"&meters_per_pixel=.004")
        track=max(metric["trajectories"],key=lambda item:len(item["points"]))
        placed=self.call("evidence/place-track",{"studyId":metric["studyId"],"trackId":track["track_id"]},201)
        entity=next(item for item in self.world()["entities"] if item["id"]==placed["entityId"])
        self.assertEqual(len(entity["trajectory"]["timesSeconds"]),placed["samples"])
        self.assertIsNone(entity["dynamics"]["mass"]["value"])
        self.assertEqual(entity["provenance"]["videoSha256"],metric["provenance"]["sha256"])
        self.upload("moving-camera.avi","video/x-msvideo")
        moved=self.upload("moving-camera.avi","video/x-msvideo",track_endpoint+"&meters_per_pixel=.004")
        track=max(moved["trajectories"],key=lambda item:len(item["points"]))
        self.assertGreater(moved["cameraAlignment"]["extentPx"],10)
        self.call("evidence/place-track",{"studyId":moved["studyId"],"trackId":track["track_id"]},400)
        corrected=self.upload("moving-camera.avi","video/x-msvideo",track_endpoint+"&meters_per_pixel=.004&stabilize=1")
        corrected_track=max(corrected["trajectories"],key=lambda item:len(item["points"]))
        expected=json.loads((self.truth/"moving-camera.json").read_text())["rows"]
        def error(points):
            return float(np.median([np.hypot(point["x_px"]-expected[point["frame_index"]][1]+expected[point["frame_index"]][3],
                                            point["y_px"]-expected[point["frame_index"]][2]) for point in points]))
        self.assertLess(error(corrected_track["points"]),error(track["points"]))
        self.call("evidence/place-track",{"studyId":corrected["studyId"],"trackId":corrected_track["track_id"]},201)

    def test_sensor_graph_compares_candidates_and_reports_contradictions(self):
        for filename,verdict in (("sensor.csv","consistent_within_uncertainty"),
                                 ("contradictory-sensor.csv","inconsistent")):
            asset=self.upload(filename,"text/csv")["evidence"]
            study=asset["studyId"]
            graph={"schema":"rdbg.science-graph.v1","objective":"Evaluate declared decay models","nodes":[
                {"id":"observations","tool":"evidence.sensor","evidenceIds":[study],"args":{"studyId":study}},
                {"id":"prediction","tool":"compare.recordedModels","args":{"pairs":{"$ref":"observations.pairs"},
                 "unit":{"$ref":"observations.unit"},"measurementStandard":.025,"models":[
                 {"id":"decay","expression":"a*exp(-k*x)+b","parameters":{"a":1.87,"k":.61,"b":.184},"standard":0},
                 {"id":"linear","expression":"1.9-.23*x","parameters":{},"standard":0}]}}]}
            task=self.settled(self.start([test_programmable_world.instruction("analysis","run_science_graph",graph)]))
            self.assertEqual(task["status"],"ready",task)
            answer=self.call("agent/apply",{"id":task["id"]})["display"]["nodes"][-1]
            self.assertIn(study,answer["provenance"]["evidenceIds"])
            self.assertEqual([item["verdict"] for item in answer["result"]["comparisons"]],[verdict,"inconsistent"])
            self.assertIsNotNone(answer["result"]["strongestSeparationSeconds"])

    def test_model_selection_estimates_coefficients_and_isolates_invalid_candidate(self):
        asset=self.upload("sensor.csv","text/csv")["evidence"]
        study=asset["studyId"]
        graph={"schema":"rdbg.science-graph.v1","objective":"Estimate and compare candidate laws","nodes":[
            {"id":"observations","tool":"evidence.sensor","evidenceIds":[study],"args":{"studyId":study}},
            {"id":"models","tool":"model.select","args":{"pairs":{"$ref":"observations.pairs"},
             "unit":{"$ref":"observations.unit"},"tolerance":.033,"models":[
             {"id":"decay","expression":"a*exp(-k*x)+b","initial":{"a":1.5,"k":.5,"b":.3}},
             {"id":"linear","expression":"m*x+b","initial":{"m":-.4,"b":2}},
             {"id":"singularity","expression":"a/(x-x)","initial":{"a":1}}]}}]}
        task=self.settled(self.start([test_programmable_world.instruction("fit","run_science_graph",graph)]))
        self.assertEqual(task["status"],"ready",task)
        result=self.call("agent/apply",{"id":task["id"]})["display"]["nodes"][-1]["result"]
        self.assertEqual(result["selectedCandidate"],"decay")
        self.assertAlmostEqual(result["candidateFits"][0]["parameters"]["k"],.62,delta=.05)
        self.assertIn("error",result["candidateFits"][2])

    def test_prediction_comparison_handles_affine_uncertainty_and_unknown(self):
        rows=[{"id":"thermometer","predicted":{"value":20,"unit":"degC","standard":.5},
               "measured":{"value":294.15,"unit":"K","standard":.5}}]
        def compare(items):
            task=self.settled(self.start([test_programmable_world.instruction("compare","compare_predictions",{"items":items})]))
            self.assertEqual(task["status"],"ready",task)
            return self.call("agent/apply",{"id":task["id"]})["display"]
        result=compare(rows)
        self.assertAlmostEqual(result["chi2"],2)
        self.assertTrue(result["verification"]["passed"])
        rows[0]["measured"]["standard"]=None
        result=compare(rows)
        self.assertEqual(result["verdict"],"undetermined")
        self.assertIsNone(result["pValue"])

    def test_audio_attachment_retains_source_and_measured_frequency(self):
        asset=self.upload("apparatus-tone.wav","audio/wav")["evidence"]
        study=next(item for item in self.world()["investigations"] if item["id"]==asset["studyId"])
        expected=json.loads((self.truth/"audio.json").read_text())
        self.assertEqual(study["inputs"]["sourceDigest"],asset["sourceDigest"])
        self.assertAlmostEqual(study["result"]["dominantFrequencyHz"],expected["frequencyHz"],places=2)
        self.assertEqual(study["result"]["sampleRateHz"],expected["sampleRateHz"])

    def test_study_integrity_detects_content_changes_and_anchored_truncation(self):
        self.upload("sensor.csv","text/csv")
        self.upload("apparatus-tone.wav","audio/wav")
        audit=self.call("science/journal")
        self.assertTrue(audit["valid"])
        self.assertEqual(audit["checkedStudies"],2)
        records=self.world()["investigations"]
        self.assertFalse(audit_studies(records[:-1],audit["head"])["valid"])
        changed=copy.deepcopy(records)
        changed[0]["result"]["sampleCount"]+=1
        self.assertFalse(audit_studies(changed)["valid"])

    def test_sphere_fit_creates_editable_object_and_rejects_planar_evidence(self):
        rng=np.random.default_rng(720)
        vectors=rng.normal(size=(250,3))
        vectors/=np.linalg.norm(vectors,axis=1)[:,None]
        center=np.array([.23,1.4,-.32])
        points=center+vectors*.37+rng.normal(scale=.0008,size=vectors.shape)
        frame={"id":"measurement","kind":"camera","unit":"m","calibrated":True,
               "origin":[0,0,0],"rotation":[[1,0,0],[0,1,0],[0,0,1]]}
        plan=self.call("plan",{"edit":{"registerPointClouds":[{"id":"curved","frame":frame,"points":points.tolist()},
            {"id":"flat","frame":frame,"points":np.column_stack((points[:,:2],np.zeros(len(points)))).tolist()}]}})["plan"]
        self.call("execute",plan)
        for key,status in (("flat","failed"),("curved","ready")):
            task=self.settled(self.start([test_programmable_world.instruction("fit","fit_sphere",
                {"id":"fit","cloudId":key,"name":"Recovered cap","toleranceM":.004})]))
            self.assertEqual(task["status"],status,task)
        fitted=self.call("agent/apply",{"id":task["id"]})["display"]
        self.assertAlmostEqual(fitted["radiusM"],.37,places=3)
        self.assertLess(np.linalg.norm(np.asarray(fitted["centerM"])-center),.002)
        entity=next(item for item in self.world()["entities"] if item["id"]=="fit")
        self.assertEqual(entity["geometry"]["type"],"sphere")
        self.assertIsNone(entity["dynamics"]["mass"]["value"])
