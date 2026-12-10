"""Generate independent rendered inputs and ground truth for integration verification."""
import argparse
import csv
import json
import wave
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import cv2
import numpy as np


def document(path, value):
    path.write_text(json.dumps(value,indent=2)+"\n",encoding="utf-8")


def photograph(path, pixels):
    if not cv2.imwrite(str(path),pixels):
        raise RuntimeError(f"Could not write {path.name}")


def scene(root, truth, random):
    width,height=560,420
    matrix=np.array([[482.,0,279.5],[0,479.,209.5],[0,0,1.]])
    planes=[
        np.array([[-4,-3,5],[4,-3,5],[4,3,5],[-4,3,5]],float),
        np.array([[-1.15,-.8,3.1],[.68,-.8,3.1],[.68,.7,3.1],[-1.15,.7,3.1]],float),
        np.array([[.8,-.35,3.8],[1.6,-.35,3.8],[1.6,.56,3.8],[.8,.56,3.8]],float),
    ]
    images=[]
    for index,vertices in enumerate(planes):
        tile=random.integers(18,235,(420,520),dtype=np.uint8)
        tile=cv2.GaussianBlur(tile,(3,3),.5)
        for _ in range(235):
            x,y=random.integers([3,3],[517,417])
            cv2.circle(tile,(int(x),int(y)),int(random.integers(2,11)),int(random.integers(20,235)),-1)
        cv2.putText(tile,("BASE PLANE","MOVING STAGE","OPTICAL TARGET")[index],(44,216),
                    cv2.FONT_HERSHEY_SIMPLEX,1.1,240,2,cv2.LINE_AA)
        images.append(tile)
    poses=[]
    for index,(location,yaw) in enumerate([([0,0,0],0),([.34,-.015,.03],.045),([-.26,.065,.10],-.035)]):
        center=np.asarray(location,float)
        rotation=cv2.Rodrigues(np.array([0,yaw,0.]))[0]
        canvas=np.zeros((height,width),np.uint8)
        for vertices,tile in zip(planes,images):
            coords=(vertices-center)@rotation@matrix.T
            pixels=(coords[:,:2]/coords[:,2:]).astype(np.float32)
            h,w=tile.shape
            mapping=cv2.getPerspectiveTransform(np.float32([[0,0],[w-1,0],[w-1,h-1],[0,h-1]]),pixels)
            rendered=cv2.warpPerspective(tile,mapping,(width,height))
            mask=cv2.warpPerspective(np.ones_like(tile),mapping,(width,height),flags=cv2.INTER_NEAREST)
            canvas[mask!=0]=rendered[mask!=0]
        if index==2:
            cv2.rectangle(canvas,(142,130),(215,246),45,-1)
        canvas=np.clip(canvas.astype(float)+random.normal(0,.8,canvas.shape),0,255).astype(np.uint8)
        filename=f"view-{index}.png"
        photograph(root/filename,canvas)
        poses.append({"name":filename,"intrinsics":[482,479,279.5,209.5],"centerM":location,
                      "cameraToWorld":rotation.tolist(),"distortion":[0]*5})
    document(root/"calibration.json",{"schema":"rdbg.multiview-calibration.v1","views":poses})
    document(root/"contradictory-calibration.json",{"schema":"rdbg.multiview-calibration.v1",
             "views":[{**item,"centerM":[0,0,0]} for item in poses]})
    document(truth/"scene.json",{"visiblePlaneDepthsM":[5,3.1,3.8],"verticesM":[p.tolist() for p in planes],
             "cameraPoses":poses,"occludedView":2})


def recordings(root, truth, random):
    for moving in (False,True):
        name="moving-camera" if moving else "fixed-camera"
        writer=cv2.VideoWriter(str(root/(name+".avi")),cv2.VideoWriter_fourcc(*"MJPG"),24,(320,240))
        if not writer.isOpened():
            raise RuntimeError("MJPEG writer is unavailable")
        sequence=[]
        try:
            for index in range(72):
                frame=np.full((240,320,3),58,np.uint8)
                shift=round(15*np.sin(.09*index)) if moving else 0
                for x in range(8,320,22):
                    cv2.line(frame,(x+shift,0),(x+shift,239),(86,86,86),1)
                for y in range(12,240,21):
                    cv2.line(frame,(0,y),(319,y),(86,86,86),1)
                x=45+2*index+shift
                y=round(118+22*np.sin(.11*index))
                if index<5:
                    x=45+shift
                cv2.circle(frame,(x,y),11,(40,210,244),-1,cv2.LINE_AA)
                writer.write(frame)
                sequence.append([index/24,x,y,shift])
        finally:
            writer.release()
        document(truth/(name+".json"),{"columns":["time_s","image_x_px","image_y_px","cameraShiftPx"],"rows":sequence})
    times=np.linspace(0,4,61)
    ideal=1.9*np.exp(-.62*times)+.17
    observations=ideal+random.normal(0,.015,len(times))
    for name,readings in (("sensor",observations),("contradictory-sensor",observations+.24)):
        with (root/(name+".csv")).open("w",newline="") as stream:
            writer=csv.writer(stream)
            writer.writerow(["time_s","V"])
            writer.writerows(zip(times,readings))
    document(truth/"sensor.json",{"equation":"amplitude * exp(-decay * x) + offset",
             "coefficients":{"amplitude":1.9,"decay":.62,"offset":.17},"standardUncertaintyV":.015,
             "contradictoryOffsetV":.24,"samples":list(zip(times.tolist(),ideal.tolist()))})
    samples=(np.sin(2*np.pi*437*np.arange(16000)/8000)*10000).astype("<i2")
    with wave.open(str(root/"apparatus-tone.wav"),"wb") as stream:
        stream.setparams((1,2,8000,len(samples),"NONE","not compressed"))
        stream.writeframes(samples.tobytes())
    document(truth/"audio.json",{"sampleRateHz":8000,"durationSeconds":2,"frequencyHz":437,"amplitudeDigital":10000})


def apparatus(root, truth):
    canvas=np.full((360,660,3),[41,47,52],np.uint8)
    for x in range(20,660,25):
        cv2.line(canvas,(x,0),(x,359),(54,61,64),1)
    for y in range(15,360,25):
        cv2.line(canvas,(0,y),(659,y),(54,61,64),1)
    colors=[(159,189,214),(186,170,122),(168,134,191),(132,178,154)]
    for x,color in zip((90,244,408,563),colors):
        cv2.ellipse(canvas,(x+7,188),(53,15),0,0,360,(25,29,33),-1)
    for radius in range(45,0,-1):
        shade=.56+.44*np.sqrt(1-(radius/46)**2)
        cv2.circle(canvas,(90,138),radius,tuple(int(shade*v) for v in colors[0]),-1,cv2.LINE_AA)
    cv2.rectangle(canvas,(204,110),(284,180),colors[1],-1)
    cv2.ellipse(canvas,(244,180),(40,12),0,0,180,colors[1],-1)
    cv2.ellipse(canvas,(244,110),(40,12),0,0,360,(208,194,150),-1)
    cv2.fillConvexPoly(canvas,np.array([[408,83],[360,180],[456,180]],np.int32),colors[2],cv2.LINE_AA)
    cv2.ellipse(canvas,(408,180),(48,12),0,0,180,colors[2],-1)
    cv2.fillConvexPoly(canvas,np.array([[514,109],[566,97],[608,123],[608,176],[556,188],[514,162]],np.int32),colors[3],cv2.LINE_AA)
    cv2.line(canvas,(514,109),(556,136),(174,203,183),2)
    cv2.line(canvas,(556,136),(608,123),(174,203,183),2)
    cv2.line(canvas,(556,136),(556,188),(174,203,183),2)
    photograph(root/"primitive-silhouettes-unknown-scale.png",canvas)
    document(truth/"primitive-silhouettes.json",{"labels":["sphere","cylinder","cone","box"],"scale":"unknown",
             "scope":"Illustrated silhouettes for recognition and insufficient metric evidence checks."})

    bench=np.full((340,660,3),(53,65,75),np.uint8)
    cv2.rectangle(bench,(35,220),(624,260),(114,140,155),-1)
    for x in (121,312,509):
        cv2.rectangle(bench,(x-25,198),(x+25,229),(95,106,122),-1)
        cv2.line(bench,(x,202),(x,113),(145,171,190),5)
    cv2.rectangle(bench,(99,121),(143,149),(74,154,215),-1)
    cv2.ellipse(bench,(312,135),(12,46),0,0,360,(202,202,124),3)
    cv2.rectangle(bench,(496,83),(522,174),(194,205,209),-1)
    cv2.polylines(bench,[np.array([[143,132],[312,132],[509,143]],np.int32)],False,(55,145,250),2)
    cv2.putText(bench,"OPTICAL RAIL  /  SYNTHETIC",(45,301),cv2.FONT_HERSHEY_SIMPLEX,.62,(205,213,223),1,cv2.LINE_AA)
    photograph(root/"optical-rail.png",bench)
    drive=bench.copy()
    drive[:]=(44,64,60)
    terminals=[(105,145),(238,145),(371,145),(511,145)]
    for (ax,ay),(bx,by) in zip(terminals,terminals[1:]):
        cv2.line(drive,(ax,ay),(bx,by),(68,152,228),4)
    for (x,y),label in zip(terminals,("SUPPLY","SWITCH","LOAD","PROBE")):
        cv2.rectangle(drive,(x-36,y-24),(x+36,y+24),(94,116,128),-1)
        cv2.circle(drive,(x-28,y),4,(193,207,218),-1)
        cv2.circle(drive,(x+28,y),4,(193,207,218),-1)
        cv2.putText(drive,label,(x-33,y+5),cv2.FONT_HERSHEY_SIMPLEX,.38,(225,233,234),1,cv2.LINE_AA)
    photograph(root/"electrical-apparatus.png",drive)
    document(truth/"apparatus.json",{"optical":["source","lens","screen"],"electrical":["supply","switch","load","probe"],
             "scope":"Illustrated front views. Calibration and physical properties are not encoded in the pixels."})


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,default=Path("artifacts/integration-evidence"))
    parser.add_argument("--archives",action="store_true",help="Package inputs and ground truth separately")
    args=parser.parse_args()
    folder=args.output
    inputs,truth=folder/"evidence",folder/"ground-truth"
    for item in (inputs,truth):
        item.mkdir(parents=True,exist_ok=True)
    random=np.random.default_rng(37581)
    scene(inputs,truth,random)
    recordings(inputs,truth,random)
    apparatus(inputs,truth)
    if args.archives:
        for directory,suffix in ((inputs,"evidence"),(truth,"ground-truth")):
            target=folder.parent/("integration-"+suffix+".zip")
            staging=target.with_suffix(".tmp")
            with ZipFile(staging,"w",ZIP_DEFLATED) as bundle:
                for item in sorted(directory.iterdir()):
                    if item.is_file():
                        bundle.write(item,item.name)
            with ZipFile(staging) as bundle:
                if bundle.testzip() is not None:
                    raise RuntimeError(f"Failed archive verification for {target}")
            staging.replace(target)
            print(target.resolve())
    print(folder.resolve())


if __name__=="__main__":
    main()
