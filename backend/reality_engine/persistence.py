"""Versioned world persistence, autosave, and overwrite protection."""
from __future__ import annotations
import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List
from .world import normalize_world


def _safe_slug(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_-]+", "_", str(name or "world").strip()).strip("_")
    return slug[:64] or "world"


class WorldRepository:
    def __init__(self, base_dir: str | Path):
        self.base_dir = Path(base_dir)
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.autosave_dir = self.base_dir / "_autosave"
        self.autosave_dir.mkdir(parents=True, exist_ok=True)
        self.media_dir = self.base_dir / "_media"

    def store_media(self, digest, data):
        self.media_dir.mkdir(parents=True, exist_ok=True)
        target = self.media_dir/digest
        if not target.exists():
            draft = target.with_suffix(".new")
            draft.write_bytes(data)
            os.replace(draft,target)

    def load_media(self, digest):
        if not re.fullmatch(r"[a-f0-9]{64}",digest):
            raise ValueError("Invalid media identity")
        return (self.media_dir/digest).read_bytes()

    def publish_review(self, world_id, plan):
        path = self.autosave_dir / (_safe_slug(world_id)+".review.json")
        temp = path.with_suffix(".new")
        temp.write_text(json.dumps({"worldId":world_id,"plan":plan},allow_nan=False),encoding="utf-8")
        os.replace(temp,path)

    def pending_review(self, world_id):
        path = self.autosave_dir / (_safe_slug(world_id)+".review.json")
        try:
            document = json.loads(path.read_text(encoding="utf-8"))
            return document["plan"] if document["worldId"]==world_id else None
        except FileNotFoundError:
            return None

    def dismiss_review(self, world_id, request_id):
        plan = self.pending_review(world_id)
        if plan and plan["requestId"]==request_id:
            (self.autosave_dir / (_safe_slug(world_id)+".review.json")).unlink(missing_ok=True)

    def save_world(self, world: Dict[str, Any], filename: str | None = None, overwrite: bool = False) -> Dict[str, Any]:
        norm = normalize_world(world)
        slug = _safe_slug(filename or norm["name"])
        target = self.base_dir / f"{slug}.rdbg.json"
        if target.exists() and not overwrite:
            raise FileExistsError(f"World file already exists: {target.name}. Pass overwrite=True or choose a new name.")
        # Atomic write via temp file
        tmp = self.base_dir / f".{slug}.{int(time.time() * 1000)}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(norm, f, indent=2)
        os.replace(tmp, target)
        return {"savedPath": str(target), "filename": target.name, "worldId": norm["id"], "schema": norm["schema"]}

    def autosave(self, world: Dict[str, Any]) -> str:
        norm = normalize_world(world)
        target = self.autosave_dir / f"{_safe_slug(norm['id'])}.autosave.json"
        draft = target.with_suffix(".new")
        with open(draft, "w", encoding="utf-8") as f:
            json.dump(norm, f, indent=2)
        os.replace(draft,target)
        return str(target)

    def load_world(self, filename: str) -> Dict[str, Any]:
        clean = Path(filename).name
        target = self.base_dir / clean
        if not target.exists():
            raise FileNotFoundError(f"World file not found: {clean}")
        with open(target, "r", encoding="utf-8") as f:
            data = json.load(f)
        return normalize_world(data)

    def recover_world(self, world_id):
        if not isinstance(world_id,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}",world_id):
            raise ValueError("Choose a valid saved recovery point")
        path=self.autosave_dir/(world_id+".autosave.json")
        world=normalize_world(json.loads(path.read_text(encoding="utf-8")))
        if world["id"]!=world_id:
            raise ValueError("The recovery point has an inconsistent world ID")
        return world

    def recent_recovery(self):
        paths=sorted(self.autosave_dir.glob("*.autosave.json"),key=lambda path:path.stat().st_mtime,reverse=True)
        items=[]
        for path in paths[:12]:
            try:
                world=json.loads(path.read_text(encoding="utf-8"))
                if path.name==world["id"]+".autosave.json":
                    items.append({"id":world["id"],"name":world["name"]})
            except (ValueError,KeyError,OSError):
                continue
        return items

    def list_worlds(self) -> List[Dict[str, Any]]:
        out = []
        for p in sorted(self.base_dir.glob("*.rdbg.json")):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    d = json.load(f)
                out.append({"filename": p.name, "id": d.get("id"), "name": d.get("name"), "schema": d.get("schema"), "entities": len(d.get("entities", []))})
            except Exception:
                continue
        return out
