from dataclasses import replace
import itertools
import json
import math
import random
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from reality_engine.science_capabilities import CAPABILITIES
from reality_engine.science_graph import SCHEMA, catalog, run_graph
from reality_engine.composition import compose
from reality_engine.studies import run_study
from reality_engine.world import WorldSession
from reality_engine.ai_orchestrator import AIOrchestrator
from tests import test_studies


def node(key, tool, **args):
    return {"id": key, "tool": tool, "args": args}


def plan(*nodes, **options):
    return {"schema": SCHEMA, "objective": "Check scientific graph", "nodes": list(nodes), **options}


def index(run):
    return {item["id"]: item for item in run["nodes"]}


class TestScientificGraph(TestCase):
    def setUp(self):
        self.engine = AIOrchestrator(WorldSession())
        self.world = self.engine.session.world

    def test_unit_normalization_graph_order_and_scoped_cache(self):
        rng = random.Random(528)
        for _ in range(8):
            volume, temperature, amount = rng.uniform(.01, .05), rng.uniform(230, 490), rng.uniform(.1, 4)
            gas = node("gas", "sim.idealGas", volumeM3={"value":volume, "unit":"m^3"},
                       moles={"value":amount, "unit":"mol"}, temperatureK={"value":temperature-273.15, "unit":"degC"})
            use = node("surface", "sim.fluidStatics", depthM={"value":21, "unit":"cm"},
                       fluidDensityKgM3={"value":980,"unit":"kg/m^3"}, surfacePressurePa={"$ref":"gas.pressurePa"})
            copy = {**use, "id":"repeat"}
            nodes = [gas, use, copy]
            rng.shuffle(nodes)
            report = index(run_graph(plan(*nodes, strictUnits=True), self.world))
            self.assertEqual(report["gas"]["status"], "verified")
            self.assertAlmostEqual(report["gas"]["result"]["pressurePa"], amount*8.314462618*temperature/volume)
            self.assertAlmostEqual(report["surface"]["result"]["absolutePressurePa"],
                                   report["gas"]["result"]["pressurePa"]+980*9.80665*.21)
            self.assertEqual(report["repeat"]["result"], report["surface"]["result"])
            self.assertEqual(sum(report[k]["provenance"]["cached"] for k in ("surface","repeat")), 1)
            fresh = index(run_graph(plan(gas), self.world))
            self.assertFalse(fresh["gas"]["provenance"]["cached"])

    def test_failed_verification_malformed_output_and_failure_isolation(self):
        original = CAPABILITIES["sim.idealGas"]
        good_gas = node("pressure", "sim.idealGas", volumeM3=.018, moles=1.4, temperatureK=294)
        use = node("dependent", "sim.fluidStatics", fluidDensityKgM3=950, depthM=.27,
                   surfacePressurePa={"$ref":"pressure.pressurePa"})
        independent = node("unrelated", "sim.fluidStatics", fluidDensityKgM3=983, depthM=1.4)
        faulty = replace(original, run=lambda args, world: {**original.run(args, world), "pressurePa":12})
        failed = index(run_graph(plan(use, good_gas, independent), self.world,
                                 capabilities={**CAPABILITIES, "sim.idealGas":faulty}))
        self.assertEqual(failed["pressure"]["status"], "verification_failed")
        self.assertEqual(failed["dependent"]["status"], "blocked")
        self.assertEqual(failed["unrelated"]["status"], "unverified")
        for wrong in ({"pressurePa":2}, {"pressurePa":math.inf, "volumeM3":1, "moles":1, "temperatureK":1, "solvedFor":"pressurePa"}):
            invalid = replace(original, run=lambda _, __: wrong)
            record = index(run_graph(plan(good_gas), self.world,
                                     capabilities={**CAPABILITIES, "sim.idealGas":invalid}))["pressure"]
            self.assertEqual(record["error"]["stage"], "output_contract")
        bad_unit = {**use, "args":{**use["args"],"surfacePressurePa":{"$ref":"pressure.moles"}}}
        self.assertIn("Incompatible physical dimensions", index(run_graph(plan(bad_unit, good_gas), self.world))["dependent"]["error"]["message"])

    def test_evidence_contract_fit_and_identifiability(self):
        observations = [[i/11, 2.24*i/11-.17] for i in range(30)]
        measured = run_study(self.engine, "sensor", {"unit":"N", "rows":observations})["study"]
        evidence = node("sensor", "evidence.sensor", studyId=measured["id"])
        fit = node("fit", "math.fit", expression="gain*x + offset", initial={"gain":1,"offset":0},
                   pairs={"$ref":"sensor.pairs"})
        self.assertEqual(index(run_graph(plan(evidence, fit), self.world))["sensor"]["error"]["stage"], "evidence")
        evidence["evidenceIds"] = [measured["id"]]
        report = index(run_graph(plan(fit, evidence), self.world))
        self.assertEqual(report["fit"]["status"], "verified", report["fit"])
        self.assertEqual(report["fit"]["provenance"]["evidenceIds"], [measured["id"]])
        self.assertAlmostEqual(report["fit"]["result"]["parameters"]["gain"], 2.24)
        self.assertEqual(report["sensor"]["result"]["sha256"], measured["inputSha256"])
        ambiguous = {**fit, "args":{**fit["args"],"expression":"gain*x + offset*x"}}
        self.assertEqual(index(run_graph(plan(evidence, ambiguous), self.world))["fit"]["status"], "verification_failed")
        other = run_study(self.engine, "sensor", {"unit":"m", "rows":observations})["study"]
        compare = node("diagnose", "diagnose.discrepancy", observed={"$ref":"sensor.pairs"}, expected={"$ref":"other.pairs"})
        record = index(run_graph(plan(compare, evidence,
            {**node("other", "evidence.sensor", studyId=other["id"]), "evidenceIds":[other["id"]]}), self.world))["diagnose"]
        self.assertIn("matching declared units", record["error"]["message"])

    def test_geometry_ode_equivalent_units_and_graph_budget(self):
        a = [list(p) for p in itertools.product([0, .2], [0, .3], [0, .4])]
        b = [[x+.011, y, z] for x,y,z in a]
        def millimeters(points):
            return [[{"value":value*1000, "unit":"mm"} for value in row] for row in points]
        geometry = node("metric", "reconstruct.validateGeometry", reconstructedPoints=millimeters(a), referencePoints=millimeters(b))
        ode = node("ode", "math.ode", rhs=["-2.46*y0"], initial=[1.4],
                   tSpan=[{"value":0,"unit":"ms"},{"value":680,"unit":"ms"}], samples=25)
        report = index(run_graph(plan(ode, geometry, strictUnits=True), self.world))
        self.assertEqual(report["metric"]["status"], "verified")
        self.assertAlmostEqual(report["metric"]["result"]["hausdorff"]["hausdorffDistance"], .011)
        self.assertEqual(report["ode"]["status"], "verified")
        self.assertAlmostEqual(report["ode"]["result"]["rows"][-1][1], 1.4*math.exp(-2.46*.68), places=6)
        frame = {"id":"cal", "kind":"camera", "unit":"m", "calibrated":True,
                 "origin":[2,1,0], "rotation":[[1,0,0],[0,1,0],[0,0,1]]}
        compose(self.engine.session, {"registerPointClouds":[{"id":"scan_a","frame":frame,"points":a},
                                             {"id":"scan_b","frame":frame,"points":b}]})
        registered = [{**node(key, "evidence.cloud", entityId=uid), "evidenceIds":[uid]}
                      for key, uid in (("scanA","scan_a"), ("scanB","scan_b"))]
        validated = node("compare", "reconstruct.validateGeometry", reconstructedPoints={"$ref":"scanA.points"},
                         referencePoints={"$ref":"scanB.points"})
        verified = index(run_graph(plan(validated, *registered, strictUnits=True), self.engine.session.world))
        self.assertEqual(verified["compare"]["status"], "verified", verified)
        self.assertEqual(verified["compare"]["provenance"]["evidenceIds"], ["scan_a","scan_b"])
        malformed = {**ode, "dependsOn":["metric"]}
        with self.assertRaisesRegex(ValueError, "cycle"):
            run_graph(plan(malformed, {**geometry, "dependsOn":["ode"]}), self.world)
        self.assertEqual(run_graph(plan(ode), self.world, cancelled=lambda:True)["status"], "cancelled")
        ticks = itertools.count()
        self.assertEqual(run_graph(plan(geometry, budgetMs=1), self.world, clock=lambda:next(ticks))["status"], "budget_exhausted")
        flag = Event()
        operation = CAPABILITIES[geometry["tool"]]
        def stop_after_run(args, world):
            flag.set()
            return operation.run(args, world)
        override = {**CAPABILITIES, geometry["tool"]:replace(operation, run=stop_after_run)}
        self.assertEqual(run_graph(plan(geometry), self.world, flag.is_set, capabilities=override)["status"], "cancelled")


class TestScientificGraphHTTP(TestCase):
    setUp = test_studies.TestStudies.setUp
    call = test_studies.TestStudies.call

    def test_catalog_graph_journal_and_reviewed_provider_contract(self):
        capabilities = self.call("/api/science/catalog")
        self.assertEqual(capabilities["tools"], json.loads(json.dumps(catalog()))["tools"])
        live = self.call("/api/world")["world"]
        entity = next(item for item in live["entities"] if item["geometry"].get("volumeM3"))
        graph = plan(node("existing", "world.readEntity", entityId=entity["id"]),
                     node("body", "world.previewEntity", entityId="proposed_vessel", edit={"upsert":{"entities":[
                         {"id":"proposed_vessel","isStatic":True,"geometry":{"type":"box","size":[.2,.3,.5]},"pose":{"position":[1,1,2]}}
                     ]}}),
                     node("gas", "sim.idealGas", moles=1.1, temperatureK=308, volumeM3={"$ref":"body.geometryVolumeM3"}))
        report = self.call("/api/science/run", {"requestId":str(uuid4()), "plan":graph})
        self.assertEqual(index(report["result"])["gas"]["status"], "verified", report["result"])
        self.assertEqual(report["study"]["operation"], "scientificGraph")
        self.assertEqual(self.call("/api/world")["world"]["entities"], live["entities"])
        saved = self.call("/api/worlds/save", {"filename":"science_graph"})["filename"]
        self.call("/api/world/template", {"template":"empty_grid"})
        reopened = self.call("/api/worlds/load", {"filename":saved})["world"]
        self.assertEqual(reopened["investigations"][-1]["id"], report["study"]["id"])

        envelope = {"schema":"rdbg.ai-command.v1", "requestId":"science_demo", "summary":"Compute",
                    "commands":[{"id":"compute", "action":"science.runGraph", "params":graph}]}
        def adapter(_, context):
            self.assertIn("scientificCapabilities", context)
            self.assertIn("scientificEvidence", context)
            return envelope
        self.engine.planner_adapters["fixture"] = adapter
        reviewed = self.call("/api/plan", {"provider":"fixture", "prompt":"Compute a state", "scienceCatalog":True})["plan"]
        executed = self.call("/api/execute", reviewed)["results"][0]
        self.assertEqual(executed["status"], "succeeded")
        self.assertEqual(executed["result"]["diagnostics"]["status"], "complete")

    def test_manual_cancellation_and_world_change_do_not_attach_stale_result(self):
        entered, released = Event(), Event()
        request_id = str(uuid4())
        graph = plan(node("gas", "sim.idealGas", moles=1.2, volumeM3=.04, temperatureK=300))
        def hold(plan, world, stop):
            entered.set()
            if not released.wait(5):
                raise RuntimeError("Test synchronization timed out")
            return run_graph(plan, world, stop)
        with patch("reality_engine.server.run_graph", side_effect=hold), ThreadPoolExecutor(1) as pool:
            pending = pool.submit(self.call, "/api/science/run", {"requestId":request_id, "plan":graph})
            try:
                self.assertTrue(entered.wait(3))
                self.call("/api/world/template", {"template":"empty_grid"})
                self.assertTrue(self.call("/api/science/cancel", {"requestId":request_id})["cancellationRequested"])
            finally:
                released.set()
            answer = pending.result(timeout=5)
        self.assertEqual(answer["result"]["status"], "cancelled")
        self.assertIsNone(answer["study"])
        self.assertIn("changed", answer["saveReason"])
