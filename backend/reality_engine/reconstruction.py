"""Evidence-driven Reality Reconstruction: calibrated stereo, OpenCV MOG2 dynamic video tracking,
multi-object CentroidTracker, ray triangulation, and conversion into rdbg.scene.v2 worlds.

Video motion extraction and nearest-centroid multi-object tracking integrate and scientifically
harden contributions from the teammate Reality Reconstruction Engine (apps/dynamic-reconstruction):
- Explicit image-pixel units (px, px/s) unless calibrated metersPerPixel is supplied.
- Initial sample velocity is None (unknown) rather than fabricated 0.0.
- Explicit SHA-256 evidence provenance and fpsAssumed flag when container FPS is absent.
- Broad-frame camera-motion warning when foreground fraction spikes.
"""
from __future__ import annotations
from dataclasses import dataclass, field
import hashlib
import json
import math
from typing import Any, Dict, List, Optional, Sequence, Tuple
import cv2
import numpy as np
from .world import normalize_world

MAX_VIDEO_FRAMES = 30000
MIN_CONTOUR_AREA = 80


def _background_translation(previous, current):
    corners=cv2.goodFeaturesToTrack(previous,maxCorners=180,qualityLevel=.012,minDistance=8,blockSize=5)
    if corners is None or len(corners)<20:
        return None
    moved,forward,_=cv2.calcOpticalFlowPyrLK(previous,current,corners,None)
    if moved is None:
        return None
    back,reverse,_=cv2.calcOpticalFlowPyrLK(current,previous,moved,None)
    if back is None:
        return None
    valid=(forward[:,0]>0)&(reverse[:,0]>0)&(np.linalg.norm(back[:,0]-corners[:,0],axis=1)<.75)
    if np.count_nonzero(valid)<16:
        return None
    start,end=corners[valid,0],moved[valid,0]
    deltas=end-start
    estimate=np.median(deltas,axis=0)
    inliers=np.linalg.norm(deltas-estimate,axis=1)<.85
    coverage=np.ptp(start[inliers],axis=0) if np.any(inliers) else np.zeros(2)
    height,width=previous.shape
    if np.mean(inliers)<.65 or np.any(coverage<.45*np.array([width,height])) or np.linalg.norm(estimate)>.1*min(width,height):
        return None
    return np.median(deltas[inliers],axis=0)


def evidence_sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


@dataclass
class Track:
    track_id: int
    center: Tuple[float, float]
    missed_frames: int = 0
    points: List[Dict[str, Any]] = field(default_factory=list)


class CentroidTracker:
    """Greedy nearest-centroid multi-object tracker with explicit physical/pixel unit separation."""

    def __init__(self, max_distance_px: float = 80.0, max_missed_frames: int = 8, meters_per_pixel: Optional[float] = None) -> None:
        if max_distance_px <= 0 or max_missed_frames < 0:
            raise ValueError("max_distance_px must be > 0 and max_missed_frames >= 0")
        if meters_per_pixel is not None and (not math.isfinite(meters_per_pixel) or meters_per_pixel <= 0):
            raise ValueError("meters_per_pixel must be positive finite when supplied")
        self.max_distance_px = float(max_distance_px)
        self.max_missed_frames = int(max_missed_frames)
        self.meters_per_pixel = meters_per_pixel
        self.tracks: Dict[int, Track] = {}
        self.completed_tracks: List[Track] = []
        self.next_id = 1

    def update(self, detections: List[Dict[str, Any]], frame_index: int, timestamp: float, sample: bool) -> List[Dict[str, Any]]:
        candidates: List[Tuple[float, int, int]] = []
        for track_id, track in self.tracks.items():
            track.missed_frames += 1
            if track.missed_frames > self.max_missed_frames:
                continue
            for det_idx, det in enumerate(detections):
                dist = math.hypot(track.center[0] - float(det["x"]), track.center[1] - float(det["y"]))
                if dist <= self.max_distance_px:
                    candidates.append((dist, track_id, det_idx))

        candidates.sort()
        matched_tracks, matched_dets, assignments = set(), set(), {}
        for _, track_id, det_idx in candidates:
            if track_id not in matched_tracks and det_idx not in matched_dets:
                assignments[det_idx] = track_id
                matched_tracks.add(track_id)
                matched_dets.add(det_idx)

        scale = self.meters_per_pixel
        for det_idx, det in enumerate(detections):
            tid = assignments.get(det_idx)
            if tid is None:
                tid = self.next_id
                self.next_id += 1
                self.tracks[tid] = Track(tid, (float(det["x"]), float(det["y"])))
            track = self.tracks[tid]
            track.center = (float(det["x"]), float(det["y"]))
            track.missed_frames = 0
            if sample:
                pt: Dict[str, Any] = {
                    "frame_index": int(frame_index),
                    "time_s": round(float(timestamp), 4),
                    "x_px": round(track.center[0], 2),
                    "y_px": round(track.center[1], 2),
                    "vx_px_s": None,
                    "vy_px_s": None,
                    "speed_px_s": None,
                    "direction_deg": None,
                }
                if scale is not None:
                    pt["x_m"] = round(track.center[0] * scale, 5)
                    pt["y_m"] = round(track.center[1] * scale, 5)
                    pt["vx_m_s"] = None
                    pt["vy_m_s"] = None
                    pt["speed_m_s"] = None
                if track.points:
                    prev = track.points[-1]
                    dt = float(timestamp) - float(prev["time_s"])
                    if dt > 1e-9:
                        vx = (track.center[0] - float(prev["x_px"])) / dt
                        vy = (track.center[1] - float(prev["y_px"])) / dt
                        sp_px = math.hypot(vx, vy)
                        pt["vx_px_s"] = round(vx, 2)
                        pt["vy_px_s"] = round(vy, 2)
                        pt["speed_px_s"] = round(sp_px, 2)
                        pt["direction_deg"] = round(math.degrees(math.atan2(vy, vx)), 2)
                        if scale is not None:
                            pt["vx_m_s"] = round(vx * scale, 5)
                            pt["vy_m_s"] = round(vy * scale, 5)
                            pt["speed_m_s"] = round(sp_px * scale, 5)
                track.points.append(pt)
            det["track_id"] = tid

        for tid in [k for k, tr in self.tracks.items() if tr.missed_frames > self.max_missed_frames]:
            self.completed_tracks.append(self.tracks.pop(tid))
        return detections


def _detect_motion_contours(mask: np.ndarray, width: int, height: int) -> Tuple[List[Dict[str, Any]], float]:
    closing_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (19, 5))
    open_kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    closed = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, closing_kernel)
    cleaned = cv2.morphologyEx(closed, cv2.MORPH_OPEN, open_kernel)
    fg_fraction = float(np.count_nonzero(cleaned)) / float(max(1, width * height))
    contours, _ = cv2.findContours(cleaned, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    detections: List[Dict[str, Any]] = []
    for contour in contours:
        area = cv2.contourArea(contour)
        if area < MIN_CONTOUR_AREA or area > width * height * 0.30:
            continue
        x, y, bw, bh = cv2.boundingRect(contour)
        moments = cv2.moments(contour)
        if moments["m00"] == 0:
            continue
        detections.append({
            "x": moments["m10"] / moments["m00"],
            "y": moments["m01"] / moments["m00"],
            "bbox_x": int(x), "bbox_y": int(y), "bbox_width": int(bw), "bbox_height": int(bh),
            "area_px2": float(area),
        })
    return detections, fg_fraction


def analyze_video_tracking(
    path: str,
    frame_stride: int = 3,
    max_distance_px: float = 80.0,
    max_missed_frames: int = 8,
    meters_per_pixel: Optional[float] = None,
    camera_analysis: bool = False,
    stabilize: bool = False,
) -> Dict[str, Any]:
    """Decode video with OpenCV, segment moving foreground via MOG2, and track multi-object trajectories."""
    if frame_stride < 1 or frame_stride > 60:
        raise ValueError("frame_stride must be between 1 and 60")
    capture = cv2.VideoCapture(path)
    if not capture.isOpened():
        capture.release()
        raise ValueError("The video file could not be decoded by OpenCV.")

    raw_fps = float(capture.get(cv2.CAP_PROP_FPS))
    fps_assumed = not (math.isfinite(raw_fps) and raw_fps > 0)
    fps = 30.0 if fps_assumed else raw_fps

    tracker = CentroidTracker(max_distance_px=max_distance_px, max_missed_frames=max_missed_frames, meters_per_pixel=meters_per_pixel)
    subtractor = cv2.createBackgroundSubtractorMOG2(history=300, varThreshold=24, detectShadows=False)

    frames: List[Dict[str, Any]] = []
    frame_count = 0
    width = height = 0
    broad_motion_frames = 0
    previous=None
    shifts=[]
    offset=np.zeros(2,dtype=float)
    registration_count=0

    try:
        while frame_count < MAX_VIDEO_FRAMES:
            ok, frame = capture.read()
            if not ok:
                break
            height, width = frame.shape[:2]
            if camera_analysis or stabilize:
                factor=min(1,360/max(height,width))
                gray=cv2.cvtColor(frame,cv2.COLOR_BGR2GRAY)
                if factor<1:
                    gray=cv2.resize(gray,(round(width*factor),round(height*factor)),interpolation=cv2.INTER_AREA)
                if previous is not None:
                    delta=_background_translation(previous,gray)
                    if delta is not None:
                        registration_count+=1
                        offset+=delta/factor
                previous=gray
                shifts.append(offset.copy())
                if stabilize:
                    transform=np.array([[1,0,-offset[0]],[0,1,-offset[1]]],dtype=float)
                    frame=cv2.warpAffine(frame,transform,(width,height),borderMode=cv2.BORDER_REPLICATE)
            is_sample = (frame_count % frame_stride == 0)
            if frame_count == 0:
                subtractor.apply(frame, learningRate=1.0)
                detections: List[Dict[str, Any]] = []
                fg_frac = 0.0
            else:
                fg_mask = subtractor.apply(frame)
                detections, fg_frac = _detect_motion_contours(fg_mask, width, height)
                if fg_frac > 0.30:
                    broad_motion_frames += 1

            tracked = tracker.update(detections, frame_count, frame_count / fps, is_sample)
            if is_sample:
                frames.append({
                    "frame_index": frame_count,
                    "time_s": round(frame_count / fps, 4),
                    "foreground_fraction": round(fg_frac, 4),
                    "objects": [
                        {
                            "track_id": int(d["track_id"]),
                            "x_px": round(float(d["x"]), 2),
                            "y_px": round(float(d["y"]), 2),
                            "bbox": [d["bbox_x"], d["bbox_y"], d["bbox_width"], d["bbox_height"]],
                        }
                        for d in tracked
                    ],
                })
            frame_count += 1
        if frame_count == MAX_VIDEO_FRAMES:
            has_more, _ = capture.read()
            if has_more:
                raise ValueError(f"Videos may not exceed {MAX_VIDEO_FRAMES} frames.")
    finally:
        capture.release()

    if frame_count == 0:
        raise ValueError("The uploaded file contains no readable video frames.")

    trajectories = [
        {"track_id": tr.track_id, "points": tr.points}
        for tr in [*tracker.completed_tracks, *tracker.tracks.values()]
        if tr.points
    ]
    trajectories.sort(key=lambda t: t["track_id"])

    calibrated = meters_per_pixel is not None
    limitations = [
        "MOG2 motion segmentation assumes a mostly stationary camera and static background.",
        "Image-plane pixel coordinates (+x right, +y down); no 3D depth or object mass inferred." if not calibrated else f"Frontoparallel metric scale assumed ({meters_per_pixel} m/px); perspective depth distortion not corrected.",
    ]
    if fps_assumed:
        limitations.append("Container FPS metadata was missing; 30.0 FPS was assumed (time_s and velocities are unverified).")
    if broad_motion_frames > max(2, frame_count * 0.1):
        limitations.append(f"Broad foreground change detected in {broad_motion_frames} frames; camera motion or global lighting shift may corrupt tracks.")
    alignment=None
    if shifts:
        extent=float(np.linalg.norm(np.ptp(np.asarray(shifts),axis=0)))
        reliable=frame_count>1 and registration_count/max(1,frame_count-1)>=.9
        alignment={"extentPx":extent,"acceptedFraction":registration_count/max(1,frame_count-1),
                   "reliable":reliable,"stabilized":stabilize}
        limitations.append("Camera analysis estimates image translation against a static background. Rotation, zoom and depth-dependent parallax are unsupported.")

    return {
        "schema": "rdbg.video-tracking.v1",
        "width": int(width),
        "height": int(height),
        "fps": round(fps, 3),
        "fpsAssumed": fps_assumed,
        "frame_count": frame_count,
        "duration_s": round(frame_count / fps, 4),
        "sample_stride": frame_stride,
        "calibrated": calibrated,
        "metersPerPixel": meters_per_pixel,
        "broadMotionFrames": broad_motion_frames,
        "cameraAlignment": alignment,
        "units": {"position": "m" if calibrated else "px", "velocity": "m/s" if calibrated else "px/s", "time": "s"},
        "frames": frames,
        "trajectories": trajectories,
        "provenance": {"sha256": file_sha256(path), "method": "OpenCV MOG2 + CentroidTracker (integrated from Reality Reconstruction Engine)"},
        "limitations": limitations,
    }


def tracking_to_world(tracking_result: Dict[str, Any], name: str = "Tracked Video Scene") -> Dict[str, Any]:
    """Convert dynamic video tracking trajectories into editable trackedObject entities in rdbg.scene.v2."""
    calibrated = bool(tracking_result.get("calibrated", False))
    scale = float(tracking_result["metersPerPixel"]) if calibrated and tracking_result.get("metersPerPixel") else 0.01
    height = float(tracking_result.get("height", 480))
    entities = []
    for idx, tr in enumerate(tracking_result.get("trajectories", [])):
        pts = tr.get("points") or []
        if not pts:
            continue
        p0 = pts[0]
        x0 = (p0["x_m"] if calibrated else p0["x_px"] * scale)
        y0 = ((height * scale - p0["y_m"]) if calibrated else (height - p0["y_px"]) * scale)
        v_pt = next((p for p in pts if p.get("vx_px_s") is not None), None)
        vx0 = ((v_pt["vx_m_s"] if calibrated else v_pt["vx_px_s"] * scale) if v_pt else 0.0)
        vy0 = ((-v_pt["vy_m_s"] if calibrated else -v_pt["vy_px_s"] * scale) if v_pt else 0.0)
        entities.append({
            "id": f"track_{tr['track_id']}",
            "name": f"Tracked Object #{tr['track_id']}",
            "kind": "trackedObject",
            "isStatic": False,
            "geometry": {"type": "sphere", "radius": 0.12},
            "pose": {"position": [round(x0, 4), round(y0, 4), 0.0], "frameId": "camera_image_plane"},
            "dynamics": {"mass": None, "velocity": [round(vx0, 4), round(vy0, 4), 0.0]},
            "material": {"color": "#66e5d3" if idx % 2 == 0 else "#e9bc72"},
            "trajectory": pts,
            "epistemic": "measured" if calibrated else "inferred",
            "provenance": tracking_result.get("provenance"),
        })

    world = normalize_world({
        "name": name,
        "description": "Dynamic trajectories reconstructed from video evidence; object mass and 3D depth remain unknown.",
        "calibrated": calibrated,
        "coordinateFrame": {
            "id": "camera_image_plane",
            "kind": "image" if not calibrated else "camera",
            "unit": "m" if calibrated else "px",
            "calibrated": calibrated,
            "epistemic": "measured" if calibrated else "unknown",
        },
        "entities": entities,
        "evidence": [tracking_result.get("provenance")] if tracking_result.get("provenance") else [],
    })
    return {
        "world": world,
        "trackedEntities": len(entities),
        "calibrated": calibrated,
        "unknownProperties": ["dynamics.mass", "pose.z_depth", "material.density", "material.friction"],
    }


def parse_stereo_calibration(raw: Any) -> Dict[str, float]:
    record = json.loads(raw) if isinstance(raw, str) else raw
    if not isinstance(record, dict) or record.get("schema") != "rdbg.rectified-stereo.v1" or record.get("rectified") is not True:
        raise ValueError("Calibration must be a rectified rdbg.rectified-stereo.v1 record with rectified=true")
    vals = {k: float(record[k]) for k in ("fx", "fy", "cx", "cy", "baselineMeters")}
    if any(not math.isfinite(v) for v in vals.values()) or min(vals["fx"], vals["fy"], vals["baselineMeters"]) <= 0:
        raise ValueError("fx, fy, and baselineMeters must be positive finite numbers")
    return vals


def reconstruct_stereo(left_gray: np.ndarray, right_gray: np.ndarray, calibration: Dict[str, Any], max_disparity: int = 32, patch_radius: int = 2, stride: int = 4) -> Dict[str, Any]:
    cal = parse_stereo_calibration(calibration)
    L, R = np.asarray(left_gray, dtype=np.float32), np.asarray(right_gray, dtype=np.float32)
    if L.ndim != 2 or R.shape != L.shape:
        raise ValueError("Left and right images must be equal-sized 2D grayscale arrays")
    h, w, r = L.shape[0], L.shape[1], int(patch_radius)
    fx, fy, cx, cy, B = cal["fx"], cal["fy"], cal["cx"], cal["cy"], cal["baselineMeters"]

    def match_pixel(src: np.ndarray, dst: np.ndarray, x: int, y: int, sign: int):
        patch = src[y - r:y + r + 1, x - r:x + r + 1]
        if float(np.var(patch)) < 20.0: return None
        best_cost, second_cost, best_d, costs = float("inf"), float("inf"), 0, []
        for d in range(1, max_disparity + 1):
            qx = x + sign * d
            if qx - r < 0 or qx + r >= w: continue
            cost = float(np.mean(np.abs(patch - dst[y - r:y + r + 1, qx - r:qx + r + 1])))
            costs.append((d, cost))
            if cost < best_cost: best_cost, best_d = cost, d
        for d, c in costs:
            if abs(d - best_d) > 1: second_cost = min(second_cost, c)
        if not math.isfinite(second_cost) or best_cost > 25.0 or (second_cost - best_cost) < max(2.0, 0.15 * best_cost):
            return None
        return best_d, best_cost

    points, rejected = [], {"ambiguous": 0, "consistency": 0}
    for y in range(r, h - r, stride):
        for x in range(r + max_disparity, w - r, stride):
            m = match_pixel(L, R, x, y, -1)
            if m is None: rejected["ambiguous"] += 1; continue
            d0, cost = m
            rev = match_pixel(R, L, x - d0, y, 1)
            if rev is None or abs(rev[0] - d0) > 1: rejected["consistency"] += 1; continue
            z = fx * B / float(d0)
            points.append({"pixel": [int(x), int(y)], "disparity": float(d0), "pointMeters": [float((x - cx) * z / fx), float((y - cy) * z / fy), float(z)], "photometricError": float(cost)})
    if not points:
        raise ValueError("No reliable stereo matches found; check texture, rectification, and disparity range")
    return {"points": points, "valid": len(points), "rejected": rejected, "calibrated": True, "coordinateSystem": "left rectified camera: x right, y down, z forward (meters)"}


def triangulate_rays(rays: Sequence[Dict[str, Sequence[float]]]) -> Dict[str, Any]:
    if len(rays) < 2: raise ValueError("At least 2 calibrated rays required")
    A, b, parsed = np.zeros((3, 3)), np.zeros(3), []
    for r in rays:
        o, d = np.asarray(r["origin"], dtype=float), np.asarray(r["direction"], dtype=float)
        d = d / max(1e-12, float(np.linalg.norm(d)))
        P = np.eye(3) - np.outer(d, d)
        A += P; b += P @ o; parsed.append((o, d))
    pt = np.linalg.solve(A, b)
    residuals = []
    for o, d in parsed:
        delta = pt - o
        along = float(np.dot(delta, d))
        if along <= 0: raise ValueError("Triangulated point lies behind camera")
        residuals.append(float(np.linalg.norm(delta - along * d)))
    return {"pointMeters": pt.tolist(), "rayResidualMeters": residuals, "calibrated": True}


def reconstruction_to_world(points: Sequence[Dict[str, Any]], calibrated: bool = False, name: str = "Reconstructed Object", provenance: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    coords = []
    for p in points:
        v = (p.get("pointMeters") or p.get("pointRelative")) if isinstance(p, dict) else p
        if v is None or len(v) != 3: raise ValueError("Point must provide 3D coordinates")
        coords.append([float(v[0]), float(v[1]), float(v[2])])
    if not coords: raise ValueError("At least one 3D point required")
    arr = np.asarray(coords, dtype=float)
    mins, maxs = arr.min(axis=0).tolist(), arr.max(axis=0).tolist()
    world = normalize_world({
        "name": f"Reconstructed · {name}",
        "description": "Metric geometry reconstructed from calibrated observations; material properties remain unknown." if calibrated else "Relative uncalibrated geometry; scale and material properties are unknown.",
        "calibrated": calibrated,
        "coordinateFrame": {"id": "camera_left", "kind": "camera", "unit": "m" if calibrated else None, "calibrated": calibrated, "epistemic": "measured" if calibrated else "unknown"},
        "entities": [{
            "id": "reconstructed_1", "name": name, "kind": "reconstructed", "isStatic": True,
            "geometry": {"type": "pointCloud", "vertices": coords[:5000], "boundingBox": {"min": mins, "max": maxs, "size": [max(1e-4, maxs[i] - mins[i]) for i in range(3)]}},
            "pose": {"position": arr.mean(axis=0).tolist(), "frameId": "camera_left"},
            "material": {"density": None, "restitution": None, "friction": None, "color": "#e9bc72"},
            "dynamics": {"mass": None, "velocity": [0.0, 0.0, 0.0]},
            "epistemic": "measured" if calibrated else "inferred",
            "provenance": provenance or {"source": "reconstruction", "pointCount": len(coords), "calibrated": calibrated},
        }],
    })
    return {"world": world, "unknownProperties": ["material.density", "material.restitution", "material.friction", "dynamics.mass"], "calibrated": calibrated}
