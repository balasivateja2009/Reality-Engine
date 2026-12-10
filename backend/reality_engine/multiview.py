"""CPU sparse triangulation from images and externally supplied metric camera poses."""
import math

import cv2
import numpy as np


def _camera(image, record):
    intrinsics=np.asarray(record["intrinsics"],dtype=float)
    center=np.asarray(record["centerM"],dtype=float)
    rotation=np.asarray(record["cameraToWorld"],dtype=float)
    distortion=np.asarray(record.get("distortion",[0]*5),dtype=float)
    if any(not np.isfinite(item).all() for item in (intrinsics,center,rotation,distortion)):
        raise ValueError("Use finite camera calibration and metric poses")
    if (intrinsics.shape!=(4,) or center.shape!=(3,) or rotation.shape!=(3,3) or
        distortion.shape not in {(4,),(5,),(8,)} or np.linalg.norm(center)>1e4 or
        np.max(np.abs(distortion))>10 or not np.allclose(rotation.T@rotation,np.eye(3),atol=1e-5) or
        not math.isclose(float(np.linalg.det(rotation)),1,abs_tol=1e-5)):
        raise ValueError("Supply a proper camera-to-world rotation, metric translation and OpenCV distortion coefficients")
    h,w=image.shape
    fx,fy,cx,cy=intrinsics
    if min(fx,fy)<=0 or max(fx,fy)>1e6 or not (0<=cx<w and 0<=cy<h):
        raise ValueError("Use positive focal lengths and a principal point inside the original image")
    scale=min(1,720/max(w,h))
    if scale<1:
        image=cv2.resize(image,(round(w*scale),round(h*scale)),interpolation=cv2.INTER_AREA)
        sy,sx=image.shape[0]/h,image.shape[1]/w
        fx,fy,cx,cy=fx*sx,fy*sy,(cx+.5)*sx-.5,(cy+.5)*sy-.5
    intrinsic=np.array([[fx,0,cx],[0,fy,cy],[0,0,1.]])
    projection=intrinsic@np.column_stack((rotation.T,-rotation.T@center))
    orb=cv2.ORB_create(nfeatures=1600)
    keys,descriptors=orb.detectAndCompute(image,None)
    if descriptors is None or len(keys)<18:
        raise ValueError("A camera view has too few repeatable texture features")
    pixels=np.asarray([key.pt for key in keys],dtype=float).reshape(-1,1,2)
    pixels=cv2.undistortPoints(pixels,intrinsic,distortion,P=intrinsic).reshape(-1,2)
    return center,projection,pixels,descriptors


def _matches(first,second):
    matcher=cv2.BFMatcher(cv2.NORM_HAMMING)
    def ranked(a,b):
        return {items[0].queryIdx:items[0].trainIdx for items in matcher.knnMatch(a,b,k=2)
                if len(items)==2 and items[0].distance<.76*items[1].distance}
    forward=ranked(first,second)
    reverse=ranked(second,first)
    return [(a,b) for a,b in forward.items() if reverse.get(b)==a]


def triangulate_views(images, calibrations):
    if not 2<=len(images)<=4 or len(images)!=len(calibrations):
        raise ValueError("Supply 2–4 images with one calibrated metric pose per image")
    centers=np.asarray([view["centerM"] for view in calibrations],dtype=float)
    if centers.shape!=(len(images),3) or not np.isfinite(centers).all() or np.max(np.linalg.norm(centers,axis=1))>1e4:
        raise ValueError("Supply finite metric camera centers")
    if np.any(np.linalg.norm(centers[1:]-centers[0],axis=1)<1e-4):
        raise ValueError("Metric triangulation needs translated camera centers")
    cameras=[_camera(image,record) for image,record in zip(images,calibrations)]
    return _triangulate(cameras)


def estimate_relative_views(images, calibrations, baseline=None):
    """Recover a two-view relative pose. Metric placement needs an independent baseline."""
    if len(images)!=2 or len(calibrations)!=2:
        raise ValueError("Relative camera recovery uses exactly two views")
    rotation=np.eye(3)
    provisional=[_camera(image,{**record,"centerM":[0,0,0],"cameraToWorld":rotation})
                 for image,record in zip(images,calibrations)]
    (_,left_k,left_pixels,left_features),(_,right_k,right_pixels,right_features)=provisional
    left_k,right_k=left_k[:,:3],right_k[:,:3]
    matches=_matches(left_features,right_features)
    if len(matches)<24:
        raise ValueError("Too few corresponding features to estimate relative pose")
    first,second=np.asarray(matches).T
    left,right=left_pixels[first],right_pixels[second]
    a=(np.column_stack((left,np.ones(len(left))))@np.linalg.inv(left_k).T)[:,:2]
    b=(np.column_stack((right,np.ones(len(right))))@np.linalg.inv(right_k).T)[:,:2]
    focal=min(left_k[0,0],left_k[1,1],right_k[0,0],right_k[1,1])
    threshold=1.5/focal
    essential,inliers=cv2.findEssentialMat(a,b,np.eye(3),method=cv2.RANSAC,prob=.999,threshold=threshold)
    if essential is None or essential.shape!=(3,3):
        raise ValueError("A unique essential matrix could not be estimated")
    _,rot,translation,mask=cv2.recoverPose(essential,a,b,np.eye(3),mask=inliers)
    count=int(np.count_nonzero(mask))
    _,plane=cv2.findHomography(a,b,cv2.RANSAC,threshold*2)
    if count<20 or count<len(matches)*.25 or (plane is not None and np.mean(plane)>.92):
        raise ValueError("Relative pose has insufficient parallax or is ambiguous on predominantly planar evidence")
    details={"relativePoseInliers":count,"descriptorMatches":len(matches),"cameraToReferenceRotation":rot.T.tolist(),
             "scaleStatus":"unknown" if baseline is None else "declared baseline"}
    if baseline is None:
        return {**details,"scope":"Relative orientation was estimated. Metric geometry requires an independently measured camera separation."}
    if type(baseline) not in (float,int) or not math.isfinite(baseline) or not .001<=baseline<=1000:
        raise ValueError("Supply an independently measured baseline from 0.001 to 1,000 metres")
    center=(-rot.T@translation[:,0])*baseline
    cameras=[provisional[0],(center,right_k@np.column_stack((rot,-rot@center)),right_pixels,right_features)]
    result=_triangulate(cameras)
    # OpenCV reference camera is right/down/forward. Place it at the world origin facing -Z.
    result["points"]=(np.asarray(result["points"])*[1,-1,-1]).tolist()
    return {**result,**details,"baselineM":baseline,
            "scope":"Metric scale uses a supplied baseline. Relative camera pose and sparse points are estimates."}


def _triangulate(cameras):
    _,_,_,features=cameras[0]
    tracks={}
    pairs=[]
    for index,(_,_,_,desc) in enumerate(cameras[1:],1):
        links=_matches(features,desc)
        pairs.append(len(links))
        for a,b in links:
            tracks.setdefault(a,[]).append((index,b))
    points=[]
    errors=[]
    support=[]
    for a,links in tracks.items():
        entries=[(0,a),*links]
        observations=[(cameras[i][1],cameras[i][2][k]) for i,k in entries]
        design=np.array([axis for matrix,(x,y) in observations
                         for axis in (x*matrix[2]-matrix[0],y*matrix[2]-matrix[1])])
        _,_,vectors=np.linalg.svd(design,full_matrices=False)
        vector=vectors[-1]
        if abs(vector[3])<1e-10:
            continue
        vector=vector/vector[3]
        rays=[vector[:3]-cameras[i][0] for i,_ in entries]
        angles=[np.linalg.norm(np.cross(rays[0],ray))/(np.linalg.norm(rays[0])*np.linalg.norm(ray)+1e-20)
                for ray in rays[1:]]
        if max(angles)<math.sin(math.radians(1)) or np.max(np.abs(vector[:3]))>1e4:
            continue
        estimates=[matrix@vector for matrix,_ in observations]
        if any(estimate[2]<=1e-8 for estimate in estimates):
            continue
        residuals=[float(np.linalg.norm(estimate[:2]/estimate[2]-pixel))
                   for estimate,(_,pixel) in zip(estimates,observations)]
        if max(residuals)>2:
            continue
        points.append(vector[:3].tolist())
        errors.extend(residuals)
        support.append(len(entries))
    if len(points)<12:
        raise ValueError("Too few geometric inliers. Check image overlap, calibration, pose, texture and parallax")
    return {"points":points,"valid":len(points),"pairDescriptorMatches":pairs,
            "tracksInThreeOrMoreViews":sum(count>=3 for count in support),
            "medianReprojectionPx":float(np.median(errors)),
            "scope":"Sparse static structure in declared world metres. Reprojection checks internal consistency; calibration accuracy and hidden geometry are unknown."}
