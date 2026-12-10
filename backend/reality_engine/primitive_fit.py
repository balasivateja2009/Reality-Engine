"""Geometric fitting for registered evidence with a held-out residual gate."""
import math

import numpy as np
from scipy.optimize import least_squares


def fit_sphere(points, tolerance):
    data=np.asarray(points,dtype=float)
    if data.ndim!=2 or data.shape[1]!=3 or len(data)<40 or not np.isfinite(data).all():
        raise ValueError("Sphere fitting needs at least 40 finite metric points")
    if not math.isfinite(tolerance) or not 1e-6<=tolerance<=.5:
        raise ValueError("Use a fit tolerance between one micrometre and 0.5 metres")
    indices=np.random.default_rng(82).permutation(len(data))
    held,train=data[indices[::5]],data[indices[np.arange(len(indices))%5!=0]]
    origin=train.mean(axis=0)
    relative=train-origin
    singular=np.linalg.svd(relative,compute_uv=False)
    if singular[-1]<.10*singular[0] or singular[-1]<1e-8:
        raise ValueError("The point cloud has insufficient non-planar coverage for a sphere")
    coeff,*_=np.linalg.lstsq(np.column_stack([2*relative,np.ones(len(relative))]),
                              np.sum(relative**2,axis=1),rcond=None)
    center=coeff[:3]+origin
    radius=float(np.median(np.linalg.norm(train-center,axis=1)))
    if radius<=tolerance*3:
        raise ValueError("Sphere radius is unresolved at the requested fit tolerance")
    def error(parameters):
        return np.linalg.norm(train-parameters[:3],axis=1)-parameters[3]
    answer=least_squares(error,[*center,radius],loss="soft_l1",f_scale=tolerance,
                         max_nfev=160,bounds=([-np.inf]*3+[1e-6],[np.inf]*4))
    if not answer.success:
        raise ValueError("Sphere fit did not converge")
    center,radius=answer.x[:3],float(answer.x[3])
    residual=np.abs(np.linalg.norm(held-center,axis=1)-radius)
    quantile=float(np.quantile(residual,.90))
    if quantile>tolerance or radius<=tolerance*3:
        raise ValueError("A sphere did not explain the held-out points within tolerance")
    return {"centerM":center.tolist(),"radiusM":radius,"heldOutCount":len(held),
            "heldOutResidualP90M":quantile,"toleranceM":tolerance,
            "scope":"Estimated spherical geometry from sampled registered evidence. Held-out residual measures shape agreement; material and mass are unknown."}
