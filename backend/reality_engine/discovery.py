"""Bounded sparse discovery of scalar autonomous dynamics from observed time series."""
from itertools import combinations

import numpy as np
from scipy.integrate import solve_ivp
from scipy.signal import savgol_filter


def _basis(value):
    return np.stack((np.ones_like(value),value,value**2,value**3,value*np.abs(value)),axis=0)


def discover_dynamics(args, _world):
    measurements=np.asarray(args["pairs"],dtype=float)
    time,observed=measurements.T
    intervals=np.diff(time)
    if not np.isfinite(measurements).all() or np.any(intervals<=0) or not np.allclose(intervals,intervals.mean(),rtol=.02,atol=1e-9):
        raise ValueError("Dynamics discovery requires finite observations sampled at near-uniform, increasing times")
    duration=time[-1]-time[0]
    scale=float(np.max(np.abs(observed)))
    if scale<=1e-12 or np.ptp(observed)<.01*scale or duration>1e4:
        raise ValueError("The recording must cover resolvable state variation in a bounded time interval")
    norm=observed/scale
    cut=3*len(time)//4
    window=7 if cut>=25 else 5
    train=norm[:cut]
    derivative=savgol_filter(train,window,2,deriv=1,delta=float(intervals.mean()))
    trim=slice(window//2,-window//2)
    y=derivative[trim]
    matrix=_basis(train[trim]).T
    terms=("1","u","u²","u³","u|u|")
    ranked=[]
    for size in range(1,4):
        for indexes in combinations(range(len(terms)),size):
            design=matrix[:,indexes]
            if np.linalg.cond(design)>1e4:
                continue
            coef=np.linalg.lstsq(design,y,rcond=None)[0]
            error=float(np.mean((design@coef-y)**2))
            ranked.append((len(y)*np.log(max(error,1e-16))+len(indexes)*np.log(len(y)),indexes,coef))
    if not ranked:
        raise ValueError("No identifiable equation was found in the candidate library")
    candidates=[]
    test=time[cut-1:]
    for bic,indexes,coef in sorted(ranked,key=lambda item:item[0])[:6]:
        indexes=np.asarray(indexes)
        count=0
        def rate(_time,state):
            nonlocal count
            count+=1
            u=float(state[0])
            if count>1200 or not np.isfinite(u) or abs(u)>20:
                raise ValueError("Candidate integration escaped its supported domain")
            return [float(coef@_basis(np.array(u))[indexes])]
        try:
            prediction=solve_ivp(rate,(float(test[0]),float(test[-1])),[norm[cut-1]],
                                 t_eval=test,rtol=2e-7,atol=1e-8)
        except ValueError:
            continue
        if prediction.success:
            error=float(np.sqrt(np.mean((scale*prediction.y[0,1:]-observed[cut:])**2)))
            candidates.append({"terms":{terms[i]:float(c) for i,c in zip(indexes,coef)},
                               "trainingBIC":float(bic),"holdoutRMSE":error})
    if not candidates:
        raise ValueError("All candidate equations failed held-out numerical integration")
    best=min(item["holdoutRMSE"] for item in candidates)
    tolerance=max(args.get("noiseScale",0),.03*float(np.ptp(observed)))
    feasible=[item for item in candidates if item["holdoutRMSE"]<=best+max(tolerance*.15,1e-8)]
    selected=min(feasible,key=lambda item:(len(item["terms"]),item["trainingBIC"]))
    return {"candidate":selected,"alternatives":[item for item in feasible if item is not selected],
            "stateScale":scale,"unit":args["unit"],"holdoutSamples":len(time)-cut,
            "holdoutTolerance":tolerance,"decision":"supported empirical candidate" if selected["holdoutRMSE"]<=tolerance else "insufficient fit",
            "scope":"du/dt as shown, where u is the measured value divided by the state scale. Fits sparse scalar autonomous functions and tests the final quarter by integrating from the previous observation. Alternatives can be observationally indistinguishable."}
