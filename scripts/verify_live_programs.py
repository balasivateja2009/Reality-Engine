"""Measure unfamiliar objectives through the production HTTP runtime and a local model."""
import argparse
import json
import math
import sys
import threading
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from reality_engine.server import create_server


def near(actual, expected):
    return isinstance(actual,(int,float)) and math.isclose(actual,expected,rel_tol=1e-5,abs_tol=1e-8)


def verify_geometry(world, display):
    parts=world["entities"]
    sleeve=next((item for item in parts if item["geometry"]["type"]=="tube"),{})
    base=next((item for item in parts if item["geometry"]["type"]=="box"),{})
    geometry=sleeve.get("geometry",{})
    return {"dimensioned assembly":bool(base and sleeve.get("parentId")==base["id"]
             and all(near(geometry.get(key),spec) for key,spec in [
                 ("outerRadius",.09),("innerRadius",.052),("height",.26)]))}


def verify_function(world, display):
    view=next(iter(world["visualizations"]),{})
    parameters=view.get("parameters",{})
    rows=(display or {}).get("rows",[])
    return {"editable coefficients":near(parameters.get("bend"),.21) and near(parameters.get("slope"),-.8),
            "independent sample check":bool(rows and all(near(y,.21*x**3-.8*x) for x,y in rows))}


def verify_fluid(world, display):
    return {"absolute pressure":near((display or {}).get("absolutePressurePa"),74000+970*9.80665*1.4)}


def verify_prediction(_world, display):
    result=display or {}
    return {"chi-square":near(result.get("chi2"),(.15**2+.4**2)/(.02**2+.03**2)),
            "verdict":result.get("verdict")=="inconsistent"}


def verify_single_reading(_world, display):
    result=display or {}
    return {"chi-square":near(result.get("chi2"),(.625-.58)**2/(.01**2+.02**2)),
            "verdict":result.get("verdict")=="consistent_within_uncertainty",
            "one paired reading":len(result.get("items",[]))==1}


CHALLENGES = [
    ("Sleeve mount", "Create a fixed aluminium box base 0.32 by 0.08 by 0.25 metres at (0, 0.04, 0). "
     "Place a fixed steel hollow tube centered at (0, 0.21, 0) with outer radius 0.09 m, inner radius 0.052 m, "
     "and height 0.26 m. Make the tube a child of the box to assemble them. Inspect the final assembly.", verify_geometry),
    ("Cam response plot", "Create and show an editable function plot called Cam response on the domain -1.4 to 1.6. "
     "Plot bend*x^3+slope*x with editable parameters bend=0.21 and slope=-0.8. Compute the saved plot.", verify_function),
    ("Fluid column at reduced pressure", "Calculate the absolute pressure 1.4 m below a tank's surface. "
     "The fluid density is 970 kg/m^3 and absolute surface pressure is 74000 Pa. "
     "Use downward standard gravity 9.80665 m/s^2. Run a numerical calculation and report the computed result.", verify_fluid),
    ("Battery monitor disagreement", "Compare two predicted voltages, 3.18 V and 5.50 V, against independent "
     "measurements of 3.33 V and 5.90 V respectively. Standard uncertainty is 0.02 V for each prediction "
     "and 0.03 V for each measurement. Compute the chi-square and state whether the readings agree within uncertainty.",
     verify_prediction),
    ("Single pressure sensor reading", "Compare a single predicted pressure of 0.58 Pa with a measured pressure of 0.625 Pa. "
     "The prediction standard uncertainty is 0.01 Pa and the measurement standard uncertainty is 0.02 Pa. "
     "Compute chi-square for this one pair and use the default threshold.",verify_single_reading),
]


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--provider",choices=("ollama","local-chat"),default="ollama")
    parser.add_argument("--endpoint",required=True)
    parser.add_argument("--model",required=True)
    parser.add_argument("--output-mode",choices=("auto","structured","tools"),default="structured")
    parser.add_argument("--only",choices=tuple(str(index) for index in range(1,len(CHALLENGES)+1)))
    args=parser.parse_args()
    artifacts=ROOT/"artifacts"
    artifacts.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=artifacts) as storage:
        server,_,_=create_server("127.0.0.1",0,storage,personal=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            def request(path,payload=None):
                req=Request(f"http://127.0.0.1:{server.server_port}/api/{path}",
                            data=json.dumps(payload).encode() if payload is not None else None,
                            headers={"Content-Type":"application/json"})
                with urlopen(req,timeout=10) as reply:
                    return json.load(reply)

            for index,(name,objective,verify) in enumerate(CHALLENGES,1):
                if args.only and args.only!=str(index):
                    continue
                print(json.dumps({"case":name,"model":args.model,"started":True}),flush=True)
                request("world/template",{"template":"empty_grid"})
                start=time.monotonic()
                task=request("agent/start",{"objective":objective,"provider":args.provider,"connection":{
                    "endpoint":args.endpoint,"model":args.model,"outputMode":args.output_mode},
                    "maxCalls":9,"maxSeconds":90})["task"]
                while task["status"] in {"queued","running"} and time.monotonic()-start<105:
                    time.sleep(.75)
                    task=request("agent/task?id="+task["id"])["task"]
                report={"case":name,"model":args.model,"outputMode":args.output_mode,"status":task["status"],
                        "wallSeconds":round(time.monotonic()-start,2),"calls":task["attempts"],
                        "operations":task["successfulOperations"],"metrics":task["metrics"],
                        "events":task["events"],"summary":task["summary"],"resultPreview":task.get("resultPreview")}
                if task["status"]=="ready":
                    result=request("agent/apply",{"id":task["id"]})["display"]
                    report["independentChecks"]=verify(request("world")["world"],result)
                print(json.dumps(report),flush=True)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__=="__main__":
    main()
