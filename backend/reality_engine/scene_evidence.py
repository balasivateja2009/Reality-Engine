"""Local evidence ingestion and image-space component hypotheses.

Normalized regions and missing-property reporting are adapted from the
independent Reality Reconstruction contribution supplied by the project team.
"""
import base64
import copy
import csv
import hashlib
import io
import math
from pathlib import Path
import tempfile
import uuid

import cv2
import numpy as np
from jsonschema import validate

from .quantities import convert_unit
from .reconstruction import parse_stereo_calibration


MAX_BYTES = 12*1024*1024
IMAGE_TYPES = {".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp"}
VIDEO_TYPES = {".mp4":"video/mp4",".mov":"video/quicktime",".webm":"video/webm",".avi":"video/x-msvideo"}


def sensor_csv(data):
    if len(data)>120_000:
        raise ValueError("Use a sensor CSV of up to 120 kB")
    try:
        reader=csv.reader(io.StringIO(data.decode("utf-8-sig")),strict=True)
        header=next(reader,[])
        if len(header)!=2 or header[0].strip()!="time_s" or not 0<len(header[1].strip())<=24:
            raise ValueError("Use two CSV columns headed time_s and the measurement unit (e.g. V)")
        rows=[]
        for index,row in enumerate(reader,2):
            if index>1201 or len(row)!=2:
                raise ValueError("Use 2–1,200 rows with one timestamp and one value per row")
            rows.append([float(value) for value in row])
    except (UnicodeError,csv.Error):
        raise ValueError("Use a well-formed UTF-8 sensor CSV") from None
    return {"rows":rows,"unit":header[1].strip()}


def _frame(image, time=None):
    height,width = image.shape[:2]
    if not (1 <= height <= 4320 and 1 <= width <= 7680 and height*width <= 17000000):
        raise ValueError("Use evidence frames no larger than 17 megapixels")
    scale = min(1,600/max(width,height))
    pixels = cv2.resize(image,(max(1,round(width*scale)),max(1,round(height*scale))),interpolation=cv2.INTER_AREA) if scale < 1 else image
    ok, encoded = cv2.imencode(".jpg",pixels,[cv2.IMWRITE_JPEG_QUALITY,78])
    if not ok:
        raise ValueError("Could not prepare an evidence preview")
    return {"width":width,"height":height,"timeSeconds":time,"previewJpeg":base64.b64encode(encoded).decode("ascii")}


def inspect_attachment(data, filename):
    filename = Path(filename).name[:120]
    suffix = Path(filename).suffix.lower()
    if suffix==".wav":
        if len(data)>4*1024*1024 or not data.startswith(b"RIFF") or data[8:12]!=b"WAVE":
            raise ValueError("Attach a 16-bit PCM WAV file up to 4 MB")
        return {"id":uuid.uuid4().hex,"kind":"media","name":filename,"sourceDigest":hashlib.sha256(data).hexdigest(),
                "mediaType":"audio/wav","bytes":len(data),"frames":[],"annotations":None}
    if suffix==".csv":
        return {"id":uuid.uuid4().hex,"kind":"media","name":filename,"sourceDigest":hashlib.sha256(data).hexdigest(),
                "mediaType":"text/csv","bytes":len(data),"frames":[],"annotations":None,"sensorInput":sensor_csv(data)}
    if not data or len(data)>MAX_BYTES or suffix not in IMAGE_TYPES.keys()|VIDEO_TYPES.keys():
        raise ValueError("Attach a supported image, video, or sensor CSV")
    if suffix in IMAGE_TYPES:
        signatures = {".png":b"\x89PNG\r\n\x1a\n",".jpg":b"\xff\xd8",".jpeg":b"\xff\xd8",".webp":b"RIFF"}
        if not data.startswith(signatures[suffix]) or (suffix==".webp" and data[8:12]!=b"WEBP"):
            raise ValueError("The image format differs from its file extension")
        if suffix==".png" and (data[12:16]!=b"IHDR" or int.from_bytes(data[16:20],"big")*int.from_bytes(data[20:24],"big")>17000000):
            raise ValueError("Use a valid PNG with at most 17 megapixels")
        image = cv2.imdecode(np.frombuffer(data,np.uint8),cv2.IMREAD_COLOR|cv2.IMREAD_IGNORE_ORIENTATION)
        if image is None:
            raise ValueError("Could not decode the attached image")
        frames = [_frame(image)]
    else:
        frames = []
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/("source"+suffix)
            path.write_bytes(data)
            stream = cv2.VideoCapture(str(path))
            try:
                count = stream.get(cv2.CAP_PROP_FRAME_COUNT)
                fps = stream.get(cv2.CAP_PROP_FPS)
                indices = sorted(set([0,int(count/2),int(count-1)])) if 1 <= count <= 300000 else [0]
                for index in indices:
                    if index:
                        stream.set(cv2.CAP_PROP_POS_FRAMES,index)
                    ok, image = stream.read()
                    actual = stream.get(cv2.CAP_PROP_POS_FRAMES)-1
                    if ok:
                        frames.append(_frame(image,actual/fps if 0<fps<=1000 and actual>=0 else None))
            finally:
                stream.release()
        if not frames:
            raise ValueError("Could not decode the attached video")
    return {"id":uuid.uuid4().hex,"kind":"media","name":filename,"sourceDigest":hashlib.sha256(data).hexdigest(),
            "mediaType":IMAGE_TYPES.get(suffix) or VIDEO_TYPES[suffix],"bytes":len(data),"frames":frames,
            "annotations":None}


def media_record(world, key):
    record = next((item for item in world.get("evidence",[]) if item.get("id")==key and item.get("kind")=="media"),None)
    if record is None:
        raise ValueError("Choose an attached image or video in this world")
    return record


def summarize_media(record):
    return {**record,"frames":[{k:v for k,v in frame.items() if k!="previewJpeg"} for frame in record["frames"]]}


def _annotation_contract():
    identifier = {"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}
    text = {"type":"string","minLength":1,"maxLength":120}
    box = {"type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1}}
    component = {"type":"object","additionalProperties":False,"required":["id","name","bbox"],"properties":{
        "id":identifier,"name":text,"bbox":box,"shape":{"enum":["box","sphere","cylinder","unknown"]}}}
    link = {"type":"object","additionalProperties":False,"required":["a","b","description"],"properties":{
        "a":identifier,"b":identifier,"description":text}}
    return {"type":"object","additionalProperties":False,"required":["evidenceId","frame","components"],"properties":{
        "evidenceId":identifier,"frame":{"type":"integer","minimum":0},
        "components":{"type":"array","minItems":1,"maxItems":24,"items":component},
        "relationships":{"type":"array","maxItems":48,"items":link}}}


ANNOTATION_SCHEMA = _annotation_contract()


def annotate_media(world, params):
    validate(params,ANNOTATION_SCHEMA)
    record=media_record(world,params["evidenceId"])
    if not 0<=params["frame"]<len(record["frames"]):
        raise ValueError("Choose an available frame")
    keys = {item["id"] for item in params["components"]}
    if len(keys) != len(params["components"]):
        raise ValueError("Component names require distinct identifiers")
    components = []
    for item in params["components"]:
        x,y,width,height=item["bbox"]
        if not all(math.isfinite(v) for v in item["bbox"]) or min(width,height)<=0 or x+width>1+1e-12 or y+height>1+1e-12:
            raise ValueError("Each component region must fit inside the image")
        components.append({**item,"status":"hypothesis","properties":{
            key:{"status":"unknown","value":None} for key in ("size","mass","material","function")}})
    relationships = copy.deepcopy(params.get("relationships",[]))
    if any(item["a"] not in keys or item["b"] not in keys or item["a"]==item["b"] for item in relationships):
        raise ValueError("Relationship hypotheses must refer to distinct annotated components")
    return {"frame":params["frame"],"components":components,"relationships":relationships,
            "scope":"Image regions and relationships are hypotheses. Metric dimensions, mass, material and function need independent evidence."}


def _proxy_contract():
    identifier = {"type":"string","pattern":"^[A-Za-z0-9_-]{1,64}$"}
    return {"type":"object","additionalProperties":False,"required":["evidenceId","componentId","id","position","size","unit","measurement"],"properties":{
        "evidenceId":identifier,"componentId":identifier,"id":identifier,
        "position":{"type":"array","minItems":3,"maxItems":3,"items":{"type":"number","minimum":-100000,"maximum":100000}},
        "size":{"type":"array","minItems":3,"maxItems":3,"items":{"type":"number","exclusiveMinimum":0}},
        "unit":{"type":"string","minLength":1,"maxLength":16},
        "measurement":{"type":"string","minLength":4,"maxLength":250}}}


MEASURED_PROXY_SCHEMA = _proxy_contract()


def measured_proxy(world, args):
    validate(args,MEASURED_PROXY_SCHEMA)
    record=media_record(world,args["evidenceId"])
    item=next((entry for entry in (record.get("annotations") or {}).get("components",[]) if entry["id"]==args["componentId"]),None)
    if item is None:
        raise ValueError("Annotate that component first")
    if any(entity["id"]==args["id"] for entity in world["entities"]):
        raise ValueError("Use a new entity ID for this evidence-linked representation")
    dimensions=[convert_unit(v,args["unit"],"m") for v in args["size"]]
    return {"upsert":{"entities":[{"id":args["id"],"kind":"reconstructed","isStatic":True,"name":item["name"],
        "epistemic":"inferred","pose":{"position":args["position"]},"geometry":{"type":"box","size":dimensions},
        "dynamics":{"mass":None},"provenance":{"evidenceId":record["id"],"sourceDigest":record["sourceDigest"],
        "componentId":item["id"],"measurement":args["measurement"],"representation":"Measured dimensions supplied separately; editable box proxy"}}]}}


def stereo_inputs(raw_pair, calibration, search):
    """Prepare matched grayscale images, rescaling the pixel-centered intrinsics with the evidence."""
    intrinsics=parse_stereo_calibration(calibration)
    if type(search) is not int or not 3<=search<=300:
        raise ValueError("Enter a matching range of 3–300 pixels in the original images")
    images=[cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_GRAYSCALE|cv2.IMREAD_IGNORE_ORIENTATION)
            for raw in raw_pair]
    if any(image is None for image in images) or images[0].shape!=images[1].shape:
        raise ValueError("Use equal-size rectified left and right images")
    height,width=images[0].shape
    if not (0<=intrinsics["cx"]<width and 0<=intrinsics["cy"]<height):
        raise ValueError("The calibrated principal point must lie inside both original images")
    scale=min(1,480/width,360/height)
    reduced_w,reduced_h=round(width*scale),round(height*scale)
    sx,sy=reduced_w/width,reduced_h/height
    if scale != 1:
        images=[cv2.resize(image,(reduced_w,reduced_h),interpolation=cv2.INTER_AREA) for image in images]
    disparity=min(64,reduced_w-7,round(search*sx))
    if disparity<3 or reduced_h<8 or reduced_w<12:
        raise ValueError("The scaled images or search range are too small for calibrated block matching")
    position=lambda name,factor:(intrinsics[name]+.5)*factor-.5
    resolved={"schema":"rdbg.rectified-stereo.v1","rectified":True,"fx":intrinsics["fx"]*sx,"fy":intrinsics["fy"]*sy,
              "cx":position("cx",sx),"cy":position("cy",sy),"baselineMeters":intrinsics["baselineMeters"]}
    stride=max(4,math.ceil(math.sqrt(reduced_w*reduced_h*disparity/80_000)))
    return {"width":reduced_w,"height":reduced_h,"maxDisparity":disparity,"stride":stride,"calibration":resolved,
            **{name:base64.b64encode(image.tobytes()).decode("ascii") for name,image in zip(("left","right"),images)}}
