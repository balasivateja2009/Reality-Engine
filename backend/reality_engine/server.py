"""Local HTTP JSON-RPC, Persistence & Video Upload Server connecting UE5 and WebGL Browser Preview to Reality Engine."""
from __future__ import annotations
import copy
import base64
import json
import os
import tempfile
import uuid
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, RLock
from typing import Any, Dict, Optional, Tuple
from urllib.parse import parse_qs, urlparse
from urllib.parse import unquote
import cv2
import numpy as np
from . import __version__
from .ai_orchestrator import AIOrchestrator
from .composition import prepare_composition, world_digest
from .construction_geometry import SHAPES
from .construction_tools import TOOLS
from .instruments import sample_instrument
from .journal import audit_studies
from .multiview import estimate_relative_views, triangulate_views
from .persistence import WorldRepository
from .providers import Connection
from .studies import audio_report, record_run, run_study, sensor_report, spring_edit, stereo_report
from .workflows import advance_workflow, create_workflow, equipment_edit, public_workflow
from .quantities import convert_unit, transform_points_3d
from .reconstruction import analyze_video_tracking, tracking_to_world
from .scene_evidence import MAX_BYTES, inspect_attachment, media_record, stereo_inputs, summarize_media
from .science_graph import catalog, run_graph
from .agent_runtime import AgentRuntime
from .program_vm import OPERATIONS, VERSION, OperationError, catalog as program_catalog
from .solvers import compare_experiment_branches, trace_optical_bench
from .validation import validate_geometry
from .world import MATERIAL_LIBRARY, WORLD_TEMPLATES, WorldSession, build_world_template, export_unreal_adapter, world_optical_elements

MAX_VIDEO_BYTES = 200 * 1024 * 1024
PREVIEW_PATH = Path(__file__).resolve().parents[2] / "preview" / "index.html"
WORLD_FILES = {
    "/world/": ("studio.html", "text/html"),
    "/world/compat": ("world.html", "text/html"),
    "/world/studio.css": ("studio.css", "text/css"),
    "/world/studio.js": ("studio.js", "text/javascript"),
    "/world/studio-scene.js": ("studio-scene.js", "text/javascript"),
    "/world/studio-results.js": ("studio-results.js", "text/javascript"),
    "/world/OrbitControls.js": ("node_modules/three/examples/jsm/controls/OrbitControls.js", "text/javascript"),
    "/world/world.css": ("world.css", "text/css"),
    "/world/world.js": ("world.js", "text/javascript"),
    "/world/campus.js": ("campus.js", "text/javascript"),
    "/world/lab-tools.js": ("lab-tools.js", "text/javascript"),
    "/world/workflows.js": ("workflows.js", "text/javascript"),
    "/world/science-graph.js": ("science-graph.js", "text/javascript"),
    "/world/construction.js": ("construction.js", "text/javascript"),
    "/world/TransformControls.js": ("node_modules/three/examples/jsm/controls/TransformControls.js", "text/javascript"),
    "/world/three.module.js": ("node_modules/three/build/three.module.js", "text/javascript"),
    "/world/three.core.js": ("node_modules/three/build/three.core.js", "text/javascript"),
    "/world/Sky.js": ("node_modules/three/examples/jsm/objects/Sky.js", "text/javascript"),
}


def create_server(host: str = "127.0.0.1", port: int = 8765, storage_dir: Optional[str] = None, *,
                  personal=False, agent_provider_factory=None) -> Tuple[ThreadingHTTPServer, WorldSession, AIOrchestrator]:
    session = WorldSession(build_world_template("empty_grid") if personal else None)
    orchestrator = AIOrchestrator(session)
    repo = WorldRepository(storage_dir or os.environ.get("REALITY_ENGINE_WORLD_DIR") or (Path.home() / ".reality_engine_worlds"))
    world_lock = RLock()
    agents = AgentRuntime(repo,session,world_lock,agent_provider_factory or Connection)
    graph_lock = RLock()
    active_graphs = {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            pass

        def _send(self, code: int, payload: Dict[str, Any]):
            raw = json.dumps(payload).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-File-Name")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self):
            self._send(200, {"ok": True})

        def _local_origin(self):
            origin = self.headers.get("Origin")
            host = self.headers.get("Host", "")
            allowed_hosts = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"}
            return host in allowed_hosts and (not origin or origin == "http://" + host)

        def do_GET(self):
            path = urlparse(self.path).path
            if personal and path in {"/","/index.html","/world/examples"}:
                self.send_response(302)
                self.send_header("Location","/world/?examples=1" if path=="/world/examples" else "/world/")
                self.end_headers()
                return
            if path == "/world":
                self.send_response(308)
                self.send_header("Location", "/world/")
                self.end_headers()
                return
            if path in WORLD_FILES:
                filename, mime = WORLD_FILES[path]
                asset = PREVIEW_PATH.parent / filename
                if not asset.is_file():
                    return self._send(404, {"error": "Browser asset missing. Run npm ci in preview."})
                raw = asset.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", f"{mime}; charset=utf-8")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
                return
            if path == "/api/science/catalog":
                return self._send(200, catalog())
            if path == "/api/operations/catalog":
                params=parse_qs(urlparse(self.path).query)
                name=params.get("operation",[None])[0]
                query=params.get("query",[""])[0][:120]
                if name is not None and name not in OPERATIONS:
                    return self._send(404,{"error":"This operation is unavailable"})
                names=[name] if name is not None else program_catalog(query)
                return self._send(200,{"schema":VERSION,"operations":[OPERATIONS[key].contract(key) for key in names]})
            if path == "/api/construction/catalog":
                return self._send(200, {"shapes": {key: {"label": label, "defaults": dimensions} for key, (label, dimensions) in SHAPES.items()},
                                        "materials": sorted(MATERIAL_LIBRARY),
                                        "tools": {name: {"description": tool.description, "schema": tool.schema} for name, tool in TOOLS.items()}})
            with world_lock:
                self._get()

        def _get(self):
            path = urlparse(self.path).path
            if path in ("/", "/index.html") and PREVIEW_PATH.exists():
                html = PREVIEW_PATH.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(html)))
                self.end_headers()
                self.wfile.write(html)
                return
            if path == "/api/health":
                return self._send(200, {"status": "ok", "version": __version__, "templates": list(WORLD_TEMPLATES), "providers": orchestrator.provider_capabilities()})
            if path == "/api/examples":
                return self._send(200,{"examples":[{"id":key,"name":build_world_template(key)["name"]} for key in WORLD_TEMPLATES if key!="empty_grid"]})
            if path in {"/api/agent/current","/api/agent/tasks","/api/agent/task"}:
                if not self._local_origin():
                    return self._send(403,{"error":"Tasks are available only to the local application."})
                try:
                    world_id=session.world["id"]
                    if path.endswith("/tasks"):
                        return self._send(200,{"tasks":agents.list(world_id)})
                    task=agents.current(world_id) if path.endswith("/current") else agents.get(
                        parse_qs(urlparse(self.path).query).get("id",[None])[0],world_id)
                    return self._send(200,{"task":task})
                except OperationError as exc:
                    return self._send(400,{"error":str(exc),"diagnostic":exc.report()})
            if path == "/api/world":
                if not self._local_origin() and any(item.get("kind")=="media" for item in session.world["evidence"]):
                    return self._send(403, {"error":"Attached evidence is available only to the local application."})
                return self._send(200, {"world": session.world, "selectedIds": session.selected_ids})
            if path == "/api/evidence/original":
                if not self._local_origin():
                    return self._send(403, {"error":"Attached evidence is available only to the local application."})
                try:
                    query=parse_qs(urlparse(self.path).query)
                    item=media_record(session.world,query.get("id",[None])[0])
                    data=repo.load_media(item["sourceDigest"])
                except (FileNotFoundError,ValueError):
                    return self._send(404, {"error":"Evidence original is unavailable in this workspace."})
                self.send_response(200)
                self.send_header("Content-Type", item["mediaType"])
                self.send_header("Content-Length", str(len(data)))
                self.send_header("X-Content-Type-Options","nosniff")
                self.end_headers()
                self.wfile.write(data)
                return
            if path == "/api/workflows":
                return self._send(200, {"projects": [public_workflow(item) for item in session.world["researchProjects"]]})
            if path == "/api/review/pending":
                if not self._local_origin():
                    return self._send(403, {"error":"Reviews are available only to the local application."})
                return self._send(200,{"plan":repo.pending_review(session.world["id"])})
            if path == "/api/world/unreal":
                return self._send(200, export_unreal_adapter(session.world))
            if path == "/api/science/journal":
                if not self._local_origin():
                    return self._send(403,{"error":"Study integrity is available only to the local application."})
                expected=parse_qs(urlparse(self.path).query).get("expectedHead",[None])[0]
                return self._send(200,audit_studies(session.world["investigations"],expected))
            if path == "/api/worlds":
                payload={"worlds":repo.list_worlds()}
                if personal and self._local_origin():
                    payload["recovery"]=repo.recent_recovery()
                return self._send(200,payload)
            return self._send(404, {"error": "Not found"})

        def do_POST(self):
            parsed = urlparse(self.path)
            path, qs = parsed.path, parse_qs(parsed.query)
            length = int(self.headers.get("Content-Length", "0"))
            if path == "/api/evidence/attach":
                if not self._local_origin():
                    return self._send(403, {"error":"Attach evidence from the local application."})
                if not 0 < length <= MAX_BYTES:
                    return self._send(413, {"error":"Attach a supported image, video, or sensor CSV up to 12 MB."})
                return self._attach(length)

            if path == "/api/reconstruct/video":
                journal = qs.get("record_study") == ["1"]
                subject = qs.get("subject_id", [None])[0]
                if journal and not self._local_origin():
                    return self._send(403, {"error": "Recording evidence requires the local application origin."})
                if journal:
                    with world_lock:
                        world_id = session.world["id"]
                        if subject and subject not in {entity["id"] for entity in session.world["entities"]}:
                            return self._send(400, {"error": "The linked apparatus is no longer present"})
                if length <= 0 or length > MAX_VIDEO_BYTES:
                    return self._send(413 if length > MAX_VIDEO_BYTES else 400, {"error": "Video payload must be 1 byte – 200 MB"})
                fname = self.headers.get("X-File-Name", "upload.mp4")
                suffix = os.path.splitext(fname)[1].lower()
                if suffix not in (".mp4", ".mov", ".webm", ".avi", ".mkv"):
                    suffix = ".mp4"
                fd, tmp_path = tempfile.mkstemp(suffix=suffix)
                try:
                    with os.fdopen(fd, "wb") as f:
                        f.write(self.rfile.read(length))
                    stride = int(qs.get("frame_stride", ["3"])[0])
                    mpp_raw = qs.get("meters_per_pixel", [None])[0]
                    mpp = float(mpp_raw) if mpp_raw else None
                    check_camera=qs.get("check_camera")==["1"]
                    stabilize=qs.get("stabilize")==["1"]
                    res = analyze_video_tracking(tmp_path, frame_stride=stride, meters_per_pixel=mpp,
                                                 camera_analysis=check_camera,stabilize=stabilize)
                    if journal:
                        with world_lock:
                            if session.world["id"] != world_id:
                                return self._send(409, {"error": "The world changed while tracking. Reopen the intended world and try again."})
                            if subject and subject not in {entity["id"] for entity in session.world["entities"]}:
                                return self._send(409, {"error": "The linked apparatus was removed during tracking."})
                            inputs = {"frameStride": stride, "metersPerPixel": mpp,"stabilize":stabilize,
                                      "videoSha256": res["provenance"]["sha256"]}
                            study = record_run(session, "videoTracking", inputs, res, subject)["study"]
                            repo.autosave(session.world)
                        res = {**res, "studyId": study["id"]}
                    elif qs.get("load_world", ["1"])[0] == "1":
                        wres = tracking_to_world(res, name=f"Tracked · {fname}")
                        with world_lock:
                            session.replace_world(wres["world"], label="http.reconstruct.video")
                        res["worldConversion"] = wres
                    return self._send(200, res)
                except Exception as exc:
                    return self._send(422, {"error": str(exc)})
                finally:
                    if os.path.exists(tmp_path):
                        os.unlink(tmp_path)

            if length > 16 * 1024 * 1024:
                return self._send(413, {"error": "Payload too large"})
            try:
                body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            except Exception as exc:
                return self._send(400, {"error": f"Invalid JSON: {exc}"})
            if path.startswith(("/api/science/","/api/agent/","/api/providers/")) or path in ("/api/review/dismiss", "/api/plan", "/api/studies/run",
                    "/api/studies/assembly", "/api/evidence/stereo", "/api/evidence/multiview", "/api/evidence/place-track",
                    "/api/workflows/create", "/api/workflows/advance", "/api/workflows/assembly"):
                if not self._local_origin() or self.headers.get_content_type() != "application/json":
                    return self._send(403, {"error": "Provider and planning requests require the local application origin and JSON."})
            if path == "/api/science/run":
                return self._run_graph(body)
            if path == "/api/science/cancel":
                return self._cancel_graph(body)
            if path == "/api/evidence/stereo":
                return self._stereo_evidence(body)
            if path == "/api/evidence/multiview":
                return self._multiview_evidence(body)
            if path == "/api/evidence/place-track":
                return self._place_track(body)
            if path in {"/api/providers/probe","/api/providers/inference-test"}:
                try:
                    provider=body.get("provider")
                    if path.endswith("inference-test") and provider=="openai" and body.get("authorizeHostedRequest") is not True:
                        raise OperationError("permission","Confirm a hosted inference test before using credits")
                    conn=Connection(provider,body.get("connection"))
                    return self._send(200, conn.probe() if path.endswith("probe") else conn.inference_test(body.get("mode")))
                except (ValueError, AttributeError) as exc:
                    return self._send(400, {"error": str(exc),"category":getattr(exc,"category","input")})
            if path.startswith("/api/agent/"):
                return self._agent(path,body)
            if path == "/api/plan":
                return self._preview_plan(body)
            if path == "/api/execute" and isinstance(body, dict) and isinstance(body.get("commands"), list) and any(
                isinstance(cmd, dict) and cmd.get("action") in {"science.runGraph", "world.construct",
                    "reconstruct.annotate", "reconstruct.measuredProxy"} for cmd in body["commands"]
            ):
                if not self._local_origin() or self.headers.get_content_type() != "application/json":
                    return self._send(403, {"error": "Reviewed execution requires the local application origin and JSON."})
                if any(isinstance(cmd, dict) and cmd.get("action") == "science.runGraph" for cmd in body["commands"]):
                    return self._execute_graph_plan(body, qs.get("adapter") == ["unreal"])
            with world_lock:
                self._dispatch_json(path, body, qs.get("adapter") == ["unreal"])

        def _agent(self,path,body):
            try:
                if not isinstance(body,dict):
                    raise OperationError("argument_schema","The task request must be an object")
                with world_lock:
                    world_id=session.world["id"]
                    if path=="/api/agent/start":
                        snapshot=copy.deepcopy(session.world)
                        repo.autosave(snapshot)
                    elif path=="/api/agent/resume":
                        snapshot=copy.deepcopy(session.world)
                if path=="/api/agent/start":
                    return self._send(202,{"task":agents.start(body,snapshot)})
                if path=="/api/agent/resume":
                    return self._send(202,{"task":agents.resume(body.get("id"),body,snapshot)})
                if path=="/api/agent/cancel":
                    return self._send(200,{"cancelRequested":agents.stop(body.get("id"),world_id)})
                if path=="/api/agent/apply":
                    return self._send(200,agents.apply(body.get("id"),orchestrator))
                return self._send(404,{"error":"Unknown task operation"})
            except OperationError as exc:
                return self._send(409 if exc.category in {"stale","busy"} else 400,{"error":str(exc),"diagnostic":exc.report()})
            except (ValueError,TypeError,KeyError) as exc:
                return self._send(400,{"error":str(exc)})

        def _attach(self, length):
            try:
                with world_lock:
                    world = session.world
                data = self.rfile.read(length)
                name = unquote(self.headers.get("X-File-Name",""))
                item = inspect_attachment(data,name)
                inputs=item.pop("sensorInput",None)
                sensor=sensor_report(inputs) if inputs is not None else None
                audio=audio_report({"wav":base64.b64encode(data).decode("ascii")}) if item["mediaType"]=="audio/wav" else None
                with world_lock:
                    if world is not session.world:
                        raise ValueError("The world changed during upload. Attach the file in the current world.")
                    known = next((e for e in world["evidence"] if e.get("kind")=="media" and
                                  e["sourceDigest"]==item["sourceDigest"]),None)
                    if known:
                        return self._send(200,{"evidence":summarize_media(known)})
                    if len(world["evidence"])>=64 or sum(e.get("kind")=="media" for e in world["evidence"])>=24:
                        raise ValueError("This world has reached its evidence attachment limit.")
                    repo.store_media(item["sourceDigest"],data)
                    if sensor is not None:
                        study=record_run(session,"sensor",{**inputs,"sourceDigest":item["sourceDigest"]},sensor)["study"]
                        item.update(studyId=study["id"],sampleCount=sensor["sampleCount"],measurementUnit=inputs["unit"])
                    if audio is not None:
                        study=record_run(session,"audio",{"sourceDigest":item["sourceDigest"]},audio)["study"]
                        item["studyId"]=study["id"]
                    world["evidence"].append(item)
                    repo.autosave(world)
                return self._send(201,{"evidence":summarize_media(item)})
            except (ValueError, OSError, cv2.error, wave.Error, EOFError) as exc:
                return self._send(400,{"error":str(exc)})

        def _stereo_evidence(self, body):
            try:
                with world_lock:
                    world=copy.deepcopy(session.world)
                    digest=world_digest(world)
                    sources=[media_record(world,body[name]) for name in ("leftId","rightId")]
                    if sources[0]["sourceDigest"]==sources[1]["sourceDigest"] or any(
                            not item["mediaType"].startswith("image/") for item in sources):
                        raise ValueError("Choose two distinct attached still images")
                    raw=[repo.load_media(item["sourceDigest"]) for item in sources]
                origin=body["origin"]
                if not isinstance(origin,list) or len(origin)!=3 or not all(type(x) in (int,float) and -1e4<=x<=1e4 for x in origin):
                    raise ValueError("Give a finite camera position in world metres")
                inputs=stereo_inputs(raw,body["calibration"],body.get("searchPixels",32))
                report=stereo_report(inputs)
                if not report["sampledPoints"]:
                    raise ValueError("No reliable correspondences. Verify rectification, image order, texture and disparity.")
                key="stereo_"+uuid.uuid4().hex[:12]
                frame={"id":"camera_"+key,"kind":"camera","unit":"m","calibrated":True,"origin":origin,
                       "rotation":[[1,0,0],[0,-1,0],[0,0,-1]]}
                return self._place_reconstruction(world,digest,sources,key,"Stereo reconstruction","stereo",frame,
                                                  report,inputs,"calibrated rectified stereo")
            except (KeyError,TypeError,ValueError,OSError,cv2.error) as exc:
                return self._send(400,{"error":str(exc)})

        def _multiview_evidence(self, body):
            try:
                views=body["views"]
                if not isinstance(views,list) or not 2<=len(views)<=4:
                    raise ValueError("Use 2–4 calibrated views")
                with world_lock:
                    world=copy.deepcopy(session.world)
                    digest=world_digest(world)
                    sources=[media_record(world,view["evidenceId"]) for view in views]
                    if len({item["sourceDigest"] for item in sources})!=len(views) or any(
                        not item["mediaType"].startswith("image/") for item in sources
                    ):
                        raise ValueError("Choose distinct attached still images")
                    raw=[repo.load_media(item["sourceDigest"]) for item in sources]
                images=[cv2.imdecode(np.frombuffer(data,dtype=np.uint8),cv2.IMREAD_IGNORE_ORIENTATION)
                        for data in raw]
                if any(image is None or image.ndim!=2 for image in images):
                    raise ValueError("A source image could not be decoded")
                relative=body.get("poseMode")=="relative"
                report=estimate_relative_views(images,views,body.get("baselineM")) if relative else triangulate_views(images,views)
                if relative and "points" not in report:
                    return self._send(200,{"entityId":None,"result":report})
                report["sampledPoints"]=report.pop("points")
                key="multiview_"+uuid.uuid4().hex[:12]
                return self._place_reconstruction(world,digest,sources,key,"Calibrated multi-view reconstruction",
                    "multiview",{**world["coordinateFrame"],"id":key+"_reference"},report,{"views":views},
                    "relative camera pose and declared metric baseline" if relative else "feature triangulation from supplied metric camera poses")
            except (KeyError,TypeError,ValueError,OSError,cv2.error,np.linalg.LinAlgError) as exc:
                return self._send(400,{"error":str(exc)})

        def _place_reconstruction(self, world, digest, sources, key, name, method, frame, report, inputs, description):
            candidate,_=prepare_composition(world,{"registerPointClouds":[{"id":key,"name":name,
                "frame":frame,"points":report["sampledPoints"]}]})
            lineage=[{"id":item["id"],"sourceDigest":item["sourceDigest"]} for item in sources]
            draft=WorldSession(candidate,max_history=1)
            study=record_run(draft,method,{**inputs,"sourceImages":lineage},report,key)["study"]
            entity=next(item for item in draft.world["entities"] if item["id"]==key)
            entity["provenance"].update(source=description,sourceImages=lineage,studyId=study["id"])
            registered=next(item for item in draft.world["evidence"] if item.get("entityId")==key)
            registered["sourceImages"]=lineage
            with world_lock:
                if digest!=world_digest(session.world):
                    return self._send(409,{"error":"The world changed during reconstruction. Run it again in the current world."})
                repo.autosave(draft.world)
                session.replace_world(draft.world,"reconstruct."+method)
            return self._send(201,{"entityId":key,"result":{k:v for k,v in report.items() if k!="sampledPoints"}})

        def _place_track(self, body):
            try:
                with world_lock:
                    world=session.world
                    study=next((item for item in world["investigations"] if item["id"]==body["studyId"]
                                and item["operation"]=="videoTracking"),None)
                    if not study:
                        raise ValueError("Select a retained video tracking study")
                    report=study["result"]
                    if report.get("fpsAssumed") or not report.get("calibrated") or report.get("broadMotionFrames",0)>max(2,report.get("frame_count",0)*.1):
                        raise ValueError("Metric placement requires a stationary camera, known frame rate and measured image-plane scale")
                    alignment=report.get("cameraAlignment") or {}
                    if not alignment.get("reliable") or (not alignment.get("stabilized") and alignment.get("extentPx",0)>3):
                        raise ValueError("Camera translation is unverified or significant. Check or stabilize the recording before metric placement.")
                    asset=next((item for item in world["evidence"] if item.get("kind")=="media" and
                                item.get("sourceDigest")==study["inputs"].get("videoSha256")),None)
                    if asset is None:
                        raise ValueError("Attach the original video before placing its path")
                    track=next((item for item in report.get("trajectories",[]) if item["track_id"]==body["trackId"]),None)
                    if not track or not 3<=len(track["points"])<=5000:
                        raise ValueError("Use a retained track with at least three calibrated samples")
                    key="motion_"+uuid.uuid4().hex[:12]
                    times=[item["time_s"] for item in track["points"]]
                    if any(end<=start for start,end in zip(times,times[1:])):
                        raise ValueError("Track timestamps must be strictly increasing")
                    scale=report["metersPerPixel"]
                    points=[[item["x_px"]*scale,(report["height"]-item["y_px"])*scale,0] for item in track["points"]]
                    candidate,_=prepare_composition(world,{"registerPointClouds":[{
                        "id":key,"name":f"Recorded motion {track['track_id']}",
                        "frame":{**world["coordinateFrame"],"id":key+"_plane"},"points":points}]})
                    path=next(item for item in candidate["entities"] if item["id"]==key)
                    path["trajectory"]={"schema":"rdbg.planar-playback.v1","timesSeconds":times}
                    path["provenance"].update(evidenceId=asset["id"],videoSha256=asset["sourceDigest"],studyId=study["id"],
                        source="Observed image-plane motion at the supplied frontoparallel scale")
                    repo.autosave(candidate)
                    session.replace_world(candidate,"reconstruct.videoPath")
                return self._send(201,{"entityId":key,"samples":len(points)})
            except (KeyError,TypeError,ValueError,OSError) as exc:
                return self._send(400,{"error":str(exc)})

        def _preview_plan(self, body):
            try:
                with world_lock:
                    snapshot = WorldSession(session.world)
                selected = body.get("selectedIds", [])
                known = {entity["id"] for entity in snapshot.world["entities"]}
                if not isinstance(selected, list) or any(not isinstance(key, str) or key not in known for key in selected):
                    raise ValueError("Plan selection contains an unknown entity")
                snapshot.selected_ids = selected
                planner = AIOrchestrator(snapshot, orchestrator.planner_adapters)
                metrics = None
                if "edit" in body:
                    plan = planner.validate_planner_output({
                        "schema": "rdbg.ai-command.v1", "requestId": uuid.uuid4().hex,
                        "summary": "Structured assembly", "commands": [
                            {"id": "assembly", "action": "world.compose", "params": body["edit"]},
                        ],
                    }, user_supplied=True)
                elif "envelope" in body:
                    plan = planner.validate_planner_output(body["envelope"])
                else:
                    provider = body.get("provider")
                    if provider not in {"openai", "ollama", "local-chat", *planner.planner_adapters}:
                        raise ValueError("Choose a configured model provider for general planning")
                    if provider == "openai" and body.get("authorizeHostedRequest") is not True:
                        raise ValueError("Explicitly authorize this hosted planning request before sending scene context.")
                    feedback = body.get("feedback")
                    if feedback is not None and (not isinstance(feedback, str) or len(feedback) > 4000):
                        raise ValueError("Prior execution feedback must be text of at most 4,000 characters")
                    include_science = body.get("scienceCatalog", False)
                    if type(include_science) is not bool:
                        raise ValueError("scienceCatalog must be true or false")
                    if body.get("incremental") is True and not body.get("evidenceFrames"):
                        plan, metrics = planner.plan_increment(str(body.get("prompt", "")), provider,
                            connection=body.get("connection"), feedback=feedback)
                    else:
                        plan = planner.plan_with_provider(str(body.get("prompt", "")), provider=provider,
                            connection=body.get("connection"), feedback=feedback, include_science=include_science,
                            evidence_frames=body.get("evidenceFrames"))
                if "prompt" in body and plan["commands"]:
                    plan["objective"]=str(body["prompt"])[:1000]
                if body.get("publish") is True:
                    with world_lock:
                        if world_digest(session.world)!=plan["baseWorldDigest"]:
                            raise ValueError("The world changed while the proposed step was prepared.")
                        repo.autosave(session.world)
                        repo.publish_review(session.world["id"],plan)
                return self._send(200, {"plan": plan, **({"metrics": metrics} if metrics is not None else {})})
            except Exception as exc:
                payload = {"error": str(exc)}
                if getattr(exc, "category", None):
                    payload["category"] = exc.category
                if getattr(exc, "metrics", None):
                    payload["metrics"] = exc.metrics
                return self._send(400, payload)

        def _run_graph(self, body):
            try:
                request_id = uuid.UUID(body["requestId"]).hex
                plan = body["plan"]
                subject = body.get("subjectId")
            except (ValueError, TypeError, KeyError, AttributeError):
                return self._send(400, {"error": "Provide a UUID requestId and scientific plan"})
            with graph_lock:
                if active_graphs:
                    return self._send(409, {"error": "A scientific graph is already running. Cancel it or wait for the report."})
                stop = active_graphs[request_id] = Event()
            try:
                with world_lock:
                    snapshot = copy.deepcopy(session.world)
                    if subject and not any(item["id"] == subject for item in snapshot["entities"]):
                        raise ValueError("The graph subject is no longer in the world")
                    digest = world_digest(session.world)
                result = run_graph(plan, snapshot, stop.is_set)
                result["worldDigest"] = digest
                with world_lock:
                    if world_digest(session.world) != digest:
                        payload = {"result": result, "study": None, "saveReason": "The world changed during execution. Export this report or rerun against the current world."}
                    else:
                        payload = record_run(session, "scientificGraph", plan, result, subject)
                        repo.autosave(session.world)
                return self._send(200, payload)
            except (ValueError, TypeError, OverflowError, RecursionError) as exc:
                return self._send(400, {"error": str(exc)})
            finally:
                with graph_lock:
                    active_graphs.pop(request_id, None)

        def _execute_graph_plan(self, body, include_adapter):
            with graph_lock:
                if active_graphs:
                    return self._send(409, {"error": "A scientific graph is already running."})
                active_graphs["reviewed"] = Event()
            try:
                with world_lock:
                    self._dispatch_json("/api/execute", body, include_adapter)
            finally:
                with graph_lock:
                    active_graphs.pop("reviewed", None)

        def _cancel_graph(self, body):
            try:
                request_id = uuid.UUID(body["requestId"]).hex
            except (ValueError, TypeError, KeyError, AttributeError):
                return self._send(400, {"error": "Provide the UUID of the running scientific graph"})
            with graph_lock:
                stop = active_graphs.get(request_id)
                if stop:
                    stop.set()
            return self._send(200, {"cancellationRequested": stop is not None})

        def _dispatch_json(self, path, body, include_adapter):
            def world_response(payload):
                if include_adapter:
                    payload["unrealWorld"] = export_unreal_adapter(session.world)
                return self._send(200, payload)

            try:
                if path == "/api/workflows/create":
                    project = create_workflow(session, body)
                    repo.autosave(session.world)
                    return self._send(200, {"project": project})
                if path == "/api/workflows/advance":
                    outcome = advance_workflow(session, body.get("workflowId"), body.get("expectedStep"))
                    repo.autosave(session.world)
                    return self._send(200, outcome)
                if path == "/api/workflows/assembly":
                    edit, notes = equipment_edit(session.world, body.get("workflowId"))
                    plan = orchestrator.validate_planner_output({
                        "schema": "rdbg.ai-command.v1", "requestId": uuid.uuid4().hex,
                        "summary": "Place measured equipment bounds", "assumptions": notes,
                        "commands": [{"id": "assembly", "action": "world.compose", "params": edit}],
                    }, user_supplied=True)
                    return self._send(200, {"plan": plan})
                if path == "/api/studies/run":
                    outcome = run_study(orchestrator, body.get("operation"), body.get("inputs"), body.get("subjectId"))
                    repo.autosave(session.world)
                    return self._send(200, outcome)
                if path == "/api/studies/assembly":
                    study = next((item for item in session.world["investigations"] if item["id"] == body.get("studyId")), None)
                    if not study:
                        raise ValueError("Study is no longer in this world's history")
                    if study["operation"] == "fitSpring":
                        edit = spring_edit(study)
                        summary = "Build virtual apparatus from measured force and extension"
                    elif study["operation"] == "stereo":
                        points = study["result"].get("sampledPoints")
                        if not points:
                            raise ValueError("Point samples were not retained. Run stereo again at a coarser stride.")
                        transform = body.get("transform") or {}
                        edit = {"registerPointClouds": [{
                            "id": "stereo_" + study["id"][:8], "name": "Calibrated stereo evidence",
                            "frame": {"id": "stereo_left", "kind": "camera", "unit": "m", "calibrated": True,
                                      "origin": transform["origin"], "rotation": transform["rotation"]},
                            "points": points,
                        }]}
                        summary = "Register calibrated stereo points into the shared world"
                    else:
                        raise ValueError("This study has no spatial conversion")
                    plan = orchestrator.validate_planner_output({
                        "schema": "rdbg.ai-command.v1", "requestId": uuid.uuid4().hex, "summary": summary,
                        "commands": [{"id": "assembly", "action": "world.compose", "params": edit}],
                        "assumptions": study["result"].get("limitations", []),
                    }, user_supplied=True)
                    return self._send(200, {"plan": plan})
                if path == "/api/execute":
                    review_world_id=session.world["id"]
                    out = orchestrator.execute_envelope(body)
                    repo.dismiss_review(review_world_id,out["requestId"])
                    repo.autosave(session.world)
                    return world_response(out)
                if path == "/api/review/dismiss":
                    repo.dismiss_review(session.world["id"],body.get("requestId"))
                    return self._send(200,{"dismissed":True})
                if path == "/api/prompt":
                    provider = str(body.get("provider", "offline"))
                    if provider != "offline":
                        raise ValueError("Use /api/plan and review the plan for connected models.")
                    previous_selection = session.selected_ids
                    supplied_selection = "selectedIds" in body
                    if supplied_selection:
                        ids = body["selectedIds"]
                        known = {entity["id"] for entity in session.world["entities"]}
                        if not isinstance(ids, list) or any(not isinstance(eid, str) or eid not in known for eid in ids):
                            return self._send(400, {"error": "Prompt selection contains an unknown entity"})
                        session.selected_ids = ids
                    try:
                        env = orchestrator.plan_with_provider(str(body.get("prompt", "")), provider=provider)
                        out = orchestrator.execute_envelope(env)
                    finally:
                        if supplied_selection:
                            known = {entity["id"] for entity in session.world["entities"]}
                            session.selected_ids = [eid for eid in previous_selection if eid in known]
                    repo.autosave(session.world)
                    return world_response(out)
                if path == "/api/world/template":
                    return world_response({"world": session.load_template(str(body.get("template", "modern_lab")))})
                if path == "/api/world/select":
                    session.selected_ids = [str(x) for x in body.get("entityIds", [])]
                    return self._send(200, {"selectedIds": session.selected_ids})
                if path == "/api/world/branch":
                    return self._send(200, session.create_branch(str(body["name"]), body.get("envPatch"), body.get("lawPatch")))
                if path == "/api/world/compare-branches":
                    return self._send(200, compare_experiment_branches(session.world, float(body.get("durationSeconds", 4.0)), float(body.get("stepSeconds", 0.01)), body.get("branchNames")))
                if path == "/api/world/undo":
                    undone=session.undo()
                    if personal and undone:
                        repo.autosave(session.world)
                    return world_response({"undone":undone,"world":session.world})
                if path == "/api/world/redo":
                    redone=session.redo()
                    if personal and redone:
                        repo.autosave(session.world)
                    return world_response({"redone":redone,"world":session.world})
                if path == "/api/worlds/save":
                    return self._send(200, repo.save_world(session.world, body.get("filename"), bool(body.get("overwrite", False))))
                if path == "/api/worlds/load":
                    if "recoveryId" in body:
                        if not personal or not self._local_origin():
                            return self._send(403,{"error":"Recovery points are available only to the local application."})
                        loaded=repo.recover_world(body["recoveryId"])
                    else:
                        loaded=repo.load_world(str(body["filename"]))
                    session.replace_world(loaded,label=f"load:{loaded['id']}")
                    return world_response({"world": session.world})
                if path == "/api/optics/trace":
                    return self._send(200, trace_optical_bench(body.get("elements") or world_optical_elements(session.world), body.get("rayFanAnglesDeg")))
                if path == "/api/instruments/sample":
                    return self._send(200, sample_instrument(body["instrument"], session.world, orchestrator.current_simulation()))
                if path == "/api/units/convert":
                    return self._send(200, {"value": convert_unit(float(body["value"]), body["from"], body["to"]), "from": body["from"], "to": body["to"]})
                if path == "/api/frame/transform":
                    return self._send(200, transform_points_3d(body["points"], body["fromFrame"], body["toFrame"]))
                if path == "/api/validate/geometry":
                    return self._send(200, validate_geometry(body["reconstructedPoints"], body["referencePoints"], body.get("unit"), bool(body.get("calibrated", False)), float(body.get("instrumentStdUncertainty", 0.0))))
                return self._send(404, {"error": "Unknown endpoint"})
            except Exception as exc:
                return self._send(400, {"error": str(exc)})

    return ThreadingHTTPServer((host, port), Handler), session, orchestrator


def main(port=8765):
    server, _, _ = create_server("127.0.0.1", port, personal=True)
    print(f"Reality Engine 12.0 listening on http://127.0.0.1:{server.server_port}/world/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
