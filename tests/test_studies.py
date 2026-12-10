import base64
import io
import json
import math
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.request
import urllib.error
import wave

import numpy as np

from reality_engine.server import create_server
from tests.test_reconstruction_validation_and_bridge import _make_synthetic_video


class TestStudies(unittest.TestCase):
    def setUp(self):
        storage = tempfile.TemporaryDirectory()
        self.addCleanup(storage.cleanup)
        self.storage = Path(storage.name)
        server, _, self.engine = create_server("127.0.0.1", 0, storage.name)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.base = f"http://127.0.0.1:{server.server_address[1]}"

    def call(self, path, body=None):
        request = urllib.request.Request(self.base+path, data=json.dumps(body).encode() if body is not None else None,
                                         headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            self.fail(f"{path}: {error.read().decode()}")

    def study(self, operation, **inputs):
        return self.call("/api/studies/run", {"operation": operation, "inputs": inputs})

    def test_reconstruct_register_fit_convert_diagnose_and_reopen(self):
        rng = np.random.default_rng(321)
        image = rng.integers(0, 255, size=(44, 68), dtype=np.uint8)
        right = np.zeros_like(image)
        right[:, :-5] = image[:, 5:]
        stereo = self.study("stereo", width=68, height=44, maxDisparity=10, stride=5,
                            left=base64.b64encode(image.tobytes()).decode(),
                            right=base64.b64encode(right.tobytes()).decode(),
                            calibration={"schema":"rdbg.rectified-stereo.v1","rectified":True,"fx":84,"fy":84,
                                         "cx":34,"cy":22,"baselineMeters":.12})
        self.assertGreater(stereo["result"]["valid"], 40)
        self.assertAlmostEqual(stereo["result"]["sampledPoints"][0][2], 84*.12/5)
        plan = self.call("/api/studies/assembly", {"studyId":stereo["study"]["id"],
            "transform":{"origin":[1,2,0],"rotation":[[1,0,0],[0,-1,0],[0,0,-1]]}})["plan"]
        self.assertEqual(self.call("/api/execute", plan)["results"][0]["status"], "succeeded")

        values = [[x*.01, 38*x*.01+.03] for x in range(1, 10)]
        equipment = self.study("fitSpring", rows=values, massKg=.33, restLengthM=.45, anchorM=[4,2,0])
        self.assertAlmostEqual(equipment["result"]["stiffnessNPerM"], 38)
        plan = self.call("/api/studies/assembly", {"studyId":equipment["study"]["id"]})["plan"]
        self.assertEqual(self.call("/api/execute", plan)["results"][0]["status"], "succeeded")
        experiment = next(e["id"] for e in self.call("/api/world")["world"]["experiments"] if e["name"]=="Fitted spring model")
        self.assertGreater(len(self.study("world.runExperiment", experimentId=experiment)["result"]["temporalStates"]), 10)

        report = self.study("investigateModel", pairs=[[i, 1.24*i+.53] for i in range(12)],
                            expression="gain*x+offset", nominal={"gain":1,"offset":0})["result"]
        self.assertAlmostEqual(report["fit"]["parameters"]["gain"], 1.24)
        self.assertLess(report["fit"]["holdoutRMSE"], 1e-7)
        saved = self.call("/api/worlds/save", {"filename":"field_log"})
        self.call("/api/world/template", {"template":"empty_grid"})
        reopened = self.call("/api/worlds/load", {"filename":saved["filename"]})["world"]
        self.assertEqual(len(reopened["investigations"]), 4)
        self.assertTrue(any(entity["kind"] == "reconstructed" for entity in reopened["entities"]))

    def test_equation_and_lab_numeric_paths(self):
        derivative = self.study("math.symbolic", expression="x**3+3*x", at={"x":2})["result"]
        self.assertAlmostEqual(derivative["derivativeValue"], 15)
        ode = self.study("math.ode", rhs=["-2*y0"], initial=[2], tSpan=[0,1], samples=30)["result"]
        self.assertAlmostEqual(ode["rows"][-1][1], 2*math.exp(-2), places=6)
        net = [{"id":"source","type":"V","value":9,"n1":"a","n2":"0"},
               {"id":"r1","type":"R","value":100,"n1":"a","n2":"b"},
               {"id":"r2","type":"R","value":200,"n1":"b","n2":"0"}]
        self.assertAlmostEqual(self.study("sim.circuitDC",components=net)["result"]["nodeVoltages"]["b"], 6)
        gas = self.study("sim.idealGas", volumeM3=.024, moles=1, temperatureK=300)["result"]
        self.assertAlmostEqual(gas["pressurePa"], 8.314462618*300/.024)
        snell = self.study("sim.optics", n1=1, n2=1.5, incidentAngleDeg=0)["result"]
        self.assertTrue(any(isinstance(v,float) and abs(v-.04)<1e-6 for v in snell.values()))
        wave_result = self.study("sim.wave1D",lengthMeters=1,waveSpeed=1,durationSeconds=.2,
                                 initialDisplacement=[0,.02,.035,.02,0],steps=40)["result"]
        self.assertAlmostEqual(wave_result["courantNumber"], .02)
        particle = self.study("sim.electromagnetism", chargeC=1, massKg=2, pos0=[0,0,0],
                              vel0=[0,0,0], E=[4,0,0], B=[0,0,0], durationSeconds=.5)["result"]
        self.assertAlmostEqual(particle["rows"][-1][1], .25)
        fluid = self.study("sim.fluidStatics", fluidDensityKgM3=1000, depthM=2, submergedVolumeM3=.01)["result"]
        self.assertAlmostEqual(fluid["buoyantForceN"], 98.0665)
        heater = self.study("electrothermal", voltageV=10,resistanceOhm=10,temperatureCoefficient=0,referenceTempK=293.15,
                            initialTempK=293.15,heatLossWPerK=.5,massKg=.1,specificHeat=500,durationSeconds=50)["result"]
        self.assertAlmostEqual(heater["finalTemperatureK"],293.15+20*(1-math.exp(-.5)),places=5)
        warmed = self.study("electrothermal", voltageV=10,resistanceOhm=10,temperatureCoefficient=.004,referenceTempK=293.15,
                            initialTempK=293.15,heatLossWPerK=.5,massKg=.1,specificHeat=500,durationSeconds=50)["result"]
        self.assertLess(warmed["finalCurrentA"],1)

    def test_recorded_audio_and_sensor_data(self):
        rate = 8000
        values = (np.sin(2*np.pi*500*np.arange(rate)/rate)*9000).astype("<i2")
        audio = io.BytesIO()
        with wave.open(audio, "wb") as writer:
            writer.setparams((1, 2, rate, 0, "NONE", "not compressed"))
            writer.writeframes(values.tobytes())
        result = self.study("audio", wav=base64.b64encode(audio.getvalue()).decode())["result"]
        self.assertEqual(result["dominantFrequencyHz"], 500)
        result = self.study("sensor", rows=[[0,2],[.04,4],[.1,6]], unit="m/s²")["result"]
        self.assertEqual(result["mean"], 4)
        self.assertEqual(result["sampleStandardDeviation"], 2)

    def test_branch_and_hypothetical_force_share_the_live_session(self):
        self.study("createBranch", name="low-gravity", gY=-2.7)
        comparison = self.study("world.compareBranches", durationSeconds=.6, stepSeconds=.01)["result"]
        self.assertGreater(comparison["branches"]["low-gravity"]["maxPositionDifferenceMeters"], .05)
        self.call("/api/studies/run", {"operation":"configureForce", "subjectId":"vac_drop",
                                     "inputs":{"fx":"-2*x","fy":"0","fz":"0"}})
        current = self.call("/api/world")["world"]
        self.assertEqual(current["physicalLaws"]["mode"], "hypothetical")
        self.assertEqual(current["physicalLaws"]["customForceExpressions"][0]["targetId"], "vac_drop")
        self.assertTrue(self.study("sim.mechanics", durationSeconds=.2, stepSeconds=.01)["result"]["temporalStates"])

    def test_video_is_recorded_on_selected_apparatus_without_replacing_world(self):
        path = self.storage / "track.avi"
        _make_synthetic_video(str(path), frames=16)
        before = self.call("/api/world")["world"]
        request = urllib.request.Request(self.base+"/api/reconstruct/video?record_study=1&subject_id=vac_drop",
                                         data=path.read_bytes(), headers={"X-File-Name":"track.avi"})
        with urllib.request.urlopen(request, timeout=20) as response:
            outcome = json.load(response)
        current = self.call("/api/world")["world"]
        self.assertEqual(current["id"], before["id"])
        study = current["investigations"][-1]
        self.assertEqual(study["id"], outcome["studyId"])
        self.assertEqual(study["subjectId"], "vac_drop")
        self.assertEqual(study["inputs"]["videoSha256"], outcome["provenance"]["sha256"])
        self.assertEqual(self.engine.world_context()["recentStudies"][-1]["id"], study["id"])
