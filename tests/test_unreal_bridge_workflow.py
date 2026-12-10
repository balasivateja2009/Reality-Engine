"""Exercise the HTTP contract consumed by the native scientific tools."""
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request

from reality_engine.server import create_server


class TestUnrealBridgeWorkflow(unittest.TestCase):
    def test_edit_simulate_and_reopen_with_authoritative_snapshots(self):
        with tempfile.TemporaryDirectory() as storage:
            server, _, _ = create_server(port=0, storage_dir=storage)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                self.check_workflow(f"http://127.0.0.1:{server.server_port}")
            finally:
                server.shutdown()
                server.server_close()
                worker.join()

    def check_workflow(self, url):
        def request(path, payload=None):
            req = urllib.request.Request(
                url + path,
                data=None if payload is None else json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=10) as response:
                return json.load(response)

        def command(action, params):
            result = request("/api/execute?adapter=unreal", {
                "schema": "rdbg.ai-command.v1",
                "requestId": "native-workflow",
                "summary": action,
                "commands": [{"id": "work", "action": action, "params": params}],
            })
            self.assertEqual(result["results"][0]["status"], "succeeded", result["results"][0])
            return result

        def actor(snapshot, entity_id):
            return next(value for value in snapshot["actors"] if value["actorId"] == entity_id)

        opened = request("/api/world/template?adapter=unreal", {"template": "modern_lab"})
        self.assertEqual(opened["unrealWorld"]["worldId"], opened["world"]["id"])
        self.assertEqual(actor(opened["unrealWorld"], "bob_1")["physics"]["massKg"], 2.0)
        request("/api/world/select", {"entityIds": ["vac_drop"]})

        edited = request("/api/prompt?adapter=unreal", {"prompt": "double its mass", "selectedIds": ["bob_1"]})
        self.assertEqual([cmd["status"] for cmd in edited["results"]], ["succeeded", "succeeded"])
        self.assertEqual(actor(edited["unrealWorld"], "bob_1")["physics"]["massKg"], 4.0)
        self.assertEqual(actor(edited["unrealWorld"], "vac_drop")["physics"]["massKg"], 0.5)
        self.assertEqual(request("/api/world")["selectedIds"], ["vac_drop"])
        with self.assertRaises(urllib.error.HTTPError) as error:
            request("/api/prompt?adapter=unreal", {"prompt": "double its mass", "selectedIds": ["missing"]})
        self.assertEqual(error.exception.code, 400)
        error.exception.close()

        moved = command("world.updateEntity", {
            "entityId": "vac_drop", "patch": {"pose": {"position": [3.0, 2.2, 1.0]}},
        })
        position = actor(moved["unrealWorld"], "vac_drop")["locationCm"]
        for value, expected in zip(position, [300.0, -100.0, 220.0], strict=True):
            self.assertAlmostEqual(value, expected)
        gravity = command("world.setEnvironment", {"gravity": [0, -1.62, 0]})
        self.assertEqual(gravity["unrealWorld"]["gravityCmS2"], [0, 0, -162.0])
        run = command("sim.mechanics", {"durationSeconds": 0.2, "stepSeconds": 0.01})
        trajectory = run["results"][0]["result"]["temporalStates"]
        sample = next(entity for entity in trajectory[-1]["entities"] if entity["id"] == "vac_drop")
        self.assertAlmostEqual(trajectory[-1]["t"], 0.2)
        self.assertAlmostEqual(sample["position"][1], 2.2 - 0.5 * 1.62 * 0.2**2, delta=1e-4)
        self.assertEqual(sample["orientation"], [1.0, 0.0, 0.0, 0.0])

        saved = request("/api/worlds/save", {"filename": "native-workflow"})
        request("/api/world/template", {"template": "empty_grid"})
        restored = request("/api/worlds/load?adapter=unreal", {"filename": saved["filename"]})
        self.assertEqual(restored["unrealWorld"], run["unrealWorld"])
