import io
import unittest
import urllib.error
from unittest.mock import patch

import jsonschema

from reality_engine.construction_tools import OUTLINE_SCHEMA, TOOLS, prepare_tool_step
from reality_engine.providers import ProviderError, _request
from reality_engine.world import build_world_template


class TestConstructionTools(unittest.TestCase):
    def test_discovery_and_composable_drafts(self):
        jsonschema.Draft202012Validator.check_schema(OUTLINE_SCHEMA)
        for tool in TOOLS.values():
            jsonschema.Draft202012Validator.check_schema(tool.schema)
        world = build_world_template("empty_grid")
        draft, changes = prepare_tool_step(world, "bodies", {"items": [
            {"id": key, "parent": "", "shape": "sphere", "dimensions": [.13, 0, 0],
             "position": [x, 1, 0], "mass": 0, "anchored": anchored, "material": "steel"}
            for key, x, anchored in [("mount",0,True), ("payload", 1, False)]
        ]})
        assembled, _ = prepare_tool_step(draft, "springs", {"items": [
            {"id": "restoring", "a": "mount", "b": "payload", "stiffness": 17, "restLength": .9, "damping": .2}
        ]})
        self.assertEqual(changes["added"], 2)
        self.assertNotIn("payload", {e["id"] for e in world["entities"]})
        self.assertEqual(assembled["constraints"][-1]["stiffness"], 17)
        self.assertFalse(draft["constraints"])
        with self.assertRaises(jsonschema.ValidationError):
            prepare_tool_step(assembled, "translate", {"id": "payload", "delta": [1, 2]})

    @patch("reality_engine.providers.urllib.request.build_opener")
    def test_local_500_is_classified_without_echoing_raw_detail(self, build):
        url = "http://127.0.0.1:11434"
        raw = b'{"error":"runner error: unable to allocate CUDA memory; sensitive/path"}'
        build.return_value.open.side_effect = urllib.error.HTTPError(
            url, 500, "Internal Server Error", {}, io.BytesIO(raw)
        )
        with self.assertRaises(ProviderError) as failure:
            _request(url, "/api/chat", label="Ollama", body={})
        self.assertEqual((failure.exception.category, failure.exception.status), ("runner_memory", 500))
        self.assertNotIn("sensitive/path", str(failure.exception))

    @patch("reality_engine.providers.urllib.request.build_opener")
    def test_distinguishes_cuda_initialization_from_allocation_failure(self, build):
        raw = b'{"error":"CUDA error: shared object initialization failed"}'
        build.return_value.open.side_effect = urllib.error.HTTPError(
            "http://127.0.0.1:11434", 500, "Internal Server Error", {}, io.BytesIO(raw)
        )
        with self.assertRaises(ProviderError) as failure:
            _request("http://127.0.0.1:11434", "/api/chat", label="Ollama", body={})
        self.assertEqual(failure.exception.category, "runner_accelerator")
