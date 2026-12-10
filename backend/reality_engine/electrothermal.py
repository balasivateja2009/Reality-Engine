"""Lumped resistive heating coupled to an existing linear DC circuit."""
import math

import numpy as np
from scipy.integrate import solve_ivp

from .circuit_devices import solve_devices
from .physical_bindings import conditions_at, finite


def integrate_resistor(*, voltage, series, resistance, coefficient, reference, initial,
                       ambient, loss, capacity, duration, limit=None):
    if 1+coefficient*(min(initial,ambient)-reference)<=0:
        raise ValueError("The resistance law must stay positive down to the lesser of initial and ambient temperature")

    def state_at(temp):
        ohms=resistance*(1+coefficient*(temp-reference))
        amps=voltage/(series+ohms)
        return ohms,amps,amps**2*ohms

    evaluations=0

    def rate(_time,state):
        nonlocal evaluations
        evaluations+=1
        if evaluations>2500:
            raise ValueError("Electrothermal integration exceeded its evaluation budget")
        temperature=float(state[0])
        return [(state_at(temperature)[2]-loss*(temperature-ambient))/capacity]

    event=None
    if limit is not None:
        def at_limit(_time,state):
            return limit-state[0]
        at_limit.terminal=True
        at_limit.direction=-1
        event=at_limit

    samples=np.linspace(0,duration,121)
    result=solve_ivp(rate,(0,duration),[initial],t_eval=samples,method="Radau",
                     events=event,rtol=1e-8,atol=1e-10)
    if not result.success:
        raise ValueError("Electrothermal model did not converge")
    times,temperatures=result.t.tolist(),result.y[0].tolist()
    if result.status==1:
        times.append(float(result.t_events[0][0]))
        temperatures.append(float(result.y_events[0][0][0]))
    return [[time,temp,*state_at(temp)] for time,temp in zip(times,temperatures)],result.status==1


def heating_inputs(world, experiment):
    circuit=next((item for item in world["circuits"] if item["id"]==experiment.get("circuitId")),None)
    if not circuit or not 1<=len(circuit["components"])<=40:
        raise ValueError("Select a DC circuit with up to 40 components")
    settings=experiment["params"]
    fields={"resistorId","referenceTempK","initialTempK","temperatureCoefficient","heatLossWPerK",
            "durationSeconds","maxTemperatureK","regionId"}
    if set(settings)-fields:
        raise ValueError("Use the documented circuit heating parameters")
    resistor=next((part for part in circuit["components"] if part["id"]==settings.get("resistorId") and part["type"]=="R"),None)
    if not resistor:
        raise ValueError("Select a resistor in the circuit")
    supported={"R","V","I","SW","LAMP"}
    if any(part["type"] not in supported for part in circuit["components"]):
        raise ValueError("Circuit heating supports linear resistors, independent DC sources, open/closed switches and fixed loads")
    entity=next((item for item in world["entities"] if item["id"]==resistor.get("entityId")),None)
    if not entity:
        raise ValueError("Mount the resistor on a body with known mass and specific heat")
    mass=finite(entity["dynamics"]["mass"]["value"],"Resistor mount mass (kg)",strict=True)
    specific=finite(entity["material"]["specificHeat"]["value"],"Resistor mount specific heat (J/(kg·K))",strict=True)
    reference=finite(settings.get("referenceTempK"),"Reference temperature (K)",strict=True)
    ambient=finite(conditions_at(world,settings.get("regionId"))["temperatureK"],"Ambient temperature (K)",strict=True)
    initial=finite(settings.get("initialTempK",ambient),"Initial temperature (K)",strict=True)
    coefficient=finite(settings.get("temperatureCoefficient"),"Resistance coefficient (1/K)")
    loss=finite(settings.get("heatLossWPerK"),"Heat loss coefficient (W/K)")
    duration=finite(settings.get("durationSeconds"),"Duration (s)",strict=True)
    limit=finite(settings.get("maxTemperatureK"),"Maximum calibrated temperature (K)",strict=True)
    resistance=finite(resistor["value"],"Reference resistance (ohm)",strict=True)
    if not max(initial,ambient,reference)<limit<=5000 or duration>3600:
        raise ValueError("The calibrated limit must exceed initial, reference and ambient temperatures and be at most 5,000 K. Use a duration up to 3,600 s.")
    return circuit,resistor,{"resistance":resistance,"coefficient":coefficient,"reference":reference,
        "initial":initial,"ambient":ambient,"loss":loss,"capacity":mass*specific,"duration":duration,"limit":limit}


def simulate_heating(world, experiment):
    circuit,resistor,inputs=heating_inputs(world,experiment)
    a,b=str(resistor["n1"]),str(resistor["n2"])
    opened=[part for part in circuit["components"] if part["id"]!=resistor["id"]]
    measured=solve_devices(circuit["components"])
    if a in measured.get("floatingNodes",[]) or b in measured.get("floatingNodes",[]):
        raise ValueError("Connect the heater terminals to a referenced DC network before running this model")
    currents=measured["branchCurrents"]
    watts=measured["powerWatts"]
    if resistor["id"] not in currents or resistor["id"] not in watts:
        raise ValueError("The heater is outside the supported referenced circuit")

    def terminal_difference(parts):
        voltages=solve_devices(parts)["nodeVoltages"]
        if a not in voltages or b not in voltages:
            raise ValueError("The open heater terminals must have a defined DC voltage")
        return voltages[a]-voltages[b]

    voltage=terminal_difference(opened)
    occupied={part["id"] for part in opened}
    probe_id=next(key for i in range(41) if (key:=f"heating_probe_{i}") not in occupied)
    probe={"id":probe_id,"type":"I","n1":a,"n2":b,"value":1.0}
    series=voltage-terminal_difference([*opened,probe])
    if not math.isfinite(series) or not math.isfinite(voltage) or series < -1e-8:
        raise ValueError("The linear heater supply must have a finite nonnegative equivalent resistance")
    series=max(series,0)
    test_current=voltage/(series+inputs["resistance"])
    if not math.isclose(test_current,currents[resistor["id"]],rel_tol=1e-7,abs_tol=1e-9):
        raise ValueError("The reduced circuit failed its independent loaded-current check")
    rows,limited=integrate_resistor(voltage=voltage,series=series,**inputs)
    return {"columns":["Time (s)","Temperature (K)","Resistance (Ω)","Current (A)","Heating (W)"],"rows":rows,
            "finalTemperatureK":rows[-1][1],"finalCurrentA":rows[-1][3],"heaterComponentId":resistor["id"],
            "openCircuitVoltageV":voltage,"sourceResistanceOhm":series,"calibrationLimitReached":limited,
            "limitations":["Quasi-static linear DC circuit and a uniform resistor-mount temperature. Surrounding components stay at their authored DC values.",
                           "Linear resistance and heat-loss laws. Integration stops at the supplied upper calibration limit."]}
