from .mechanics import simulate_mechanics, compare_experiment_branches
from .circuits import solve_circuit_dc, solve_circuit_ac, solve_circuit_transient
from .multiphysics import (
    solve_heat_1d, solve_thermal_lumped, solve_ideal_gas, solve_fluid_statics,
    solve_wave_1d, solve_optics_snell, solve_thin_lens, trace_optical_bench,
    solve_lorentz_motion, compute_coulomb_field
)
