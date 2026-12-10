"""Encode actual Chrome screencast frames as a short local demonstration."""
import argparse
import base64
import json
from pathlib import Path

import cv2
import numpy as np


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frames",type=Path,default=Path("artifacts/acceptance-recording.json"))
    parser.add_argument("--output",type=Path,default=Path("artifacts/reality-engine-acceptance.mp4"))
    args=parser.parse_args()
    frames=json.loads(args.frames.read_text(encoding="utf-8"))
    if len(frames)<20:
        raise ValueError("The browser capture has too few actual frames")
    width,height,fps=960,560,12
    writer=cv2.VideoWriter(str(args.output),cv2.VideoWriter_fourcc(*"mp4v"),fps,(width,height))
    if not writer.isOpened():
        raise RuntimeError("MP4 encoding is unavailable")
    count=0
    try:
        for index,frame in enumerate(frames):
            raw=np.frombuffer(base64.b64decode(frame["data"]),dtype=np.uint8)
            image=cv2.imdecode(raw,cv2.IMREAD_COLOR)
            if image is None:
                raise ValueError("The captured browser frame could not be decoded")
            h,w=image.shape[:2]
            scale=min(width/w,height/h)
            w,h=round(w*scale),round(h*scale)
            canvas=np.full((height,width,3),17,np.uint8)
            x,y=(width-w)//2,(height-h)//2
            canvas[y:y+h,x:x+w]=cv2.resize(image,(w,h),interpolation=cv2.INTER_AREA)
            duration=(frames[index+1]["time"]-frame["time"]) if index+1<len(frames) else 1
            copies=max(1,min(12,round(duration*fps)))
            for _ in range(copies):
                writer.write(canvas)
            count+=copies
    finally:
        writer.release()
    video=cv2.VideoCapture(str(args.output))
    try:
        decoded,_=video.read()
        video.set(cv2.CAP_PROP_POS_FRAMES,count-1)
        final,_=video.read()
        if not decoded or not final:
            raise RuntimeError("The encoded recording failed decoding")
    finally:
        video.release()
    print(f"{args.output.resolve()} — {count/fps:.1f} s from {len(frames)} captured frames")


if __name__=="__main__":
    main()
