"""Safe symbolic & numerical equation engine (SymPy + SciPy). Never executes arbitrary Python code."""
from __future__ import annotations
import ast, math
from typing import Any, Dict, Optional, Sequence
import numpy as np
import sympy as sp
from scipy.integrate import solve_ivp
from scipy.optimize import least_squares

ALLOWED_FUNCS = {"sin": sp.sin, "cos": sp.cos, "tan": sp.tan, "exp": sp.exp, "log": sp.log, "sqrt": sp.sqrt, "abs": sp.Abs, "asin": sp.asin, "acos": sp.acos, "atan": sp.atan, "sinh": sp.sinh, "cosh": sp.cosh, "tanh": sp.tanh}
ALLOWED_CONSTS = {"pi": sp.pi, "e": sp.E}

def _ast_to_sympy(node: ast.AST, symbols: Dict[str, sp.Symbol], depth: int = 0) -> sp.Expr:
    if depth > 24: raise ValueError("Expression nesting limit exceeded")
    if isinstance(node, ast.Expression): return _ast_to_sympy(node.body, symbols, depth + 1)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        if not math.isfinite(float(node.value)): raise ValueError("Nonfinite numeric literal")
        return sp.Float(node.value) if isinstance(node.value, float) else sp.Integer(node.value)
    if isinstance(node, ast.Name):
        if node.id in ALLOWED_CONSTS: return ALLOWED_CONSTS[node.id]
        if node.id in symbols: return symbols[node.id]
        raise ValueError(f"Unknown symbol: {node.id}")
    if isinstance(node, ast.UnaryOp):
        v = _ast_to_sympy(node.operand, symbols, depth + 1)
        if isinstance(node.op, ast.UAdd): return v
        if isinstance(node.op, ast.USub): return -v
        raise ValueError("Unsupported unary operator")
    if isinstance(node, ast.BinOp):
        l, r = _ast_to_sympy(node.left, symbols, depth + 1), _ast_to_sympy(node.right, symbols, depth + 1)
        if isinstance(node.op, ast.Add): return l + r
        if isinstance(node.op, ast.Sub): return l - r
        if isinstance(node.op, ast.Mult): return l * r
        if isinstance(node.op, ast.Div): return l / r
        if isinstance(node.op, ast.Pow): return l ** r
        raise ValueError("Unsupported binary operator")
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        fn = node.func.id
        if fn not in ALLOWED_FUNCS or len(node.args) != 1 or node.keywords: raise ValueError(f"Unsupported function call: {fn}")
        return ALLOWED_FUNCS[fn](_ast_to_sympy(node.args[0], symbols, depth + 1))
    raise ValueError(f"Disallowed expression construct: {type(node).__name__}")

def parse_safe_expression(expr_str: str, allowed_vars: Sequence[str]) -> sp.Expr:
    s = str(expr_str).strip().replace("^", "**")
    if not s or len(s) > 512: raise ValueError("Expression must be 1–512 characters")
    return _ast_to_sympy(ast.parse(s, mode="eval"), {v: sp.Symbol(v, real=True) for v in allowed_vars})

def parse_real_expression(expr_str: str, allowed_vars: Sequence[str]) -> sp.Expr:
    try:
        expression=parse_safe_expression(expr_str,allowed_vars)
    except SyntaxError as exc:
        raise ValueError("Invalid equation syntax") from exc
    if expression.has(sp.zoo,sp.nan,sp.oo,-sp.oo,sp.I):
        raise ValueError("The equation contains a non-finite or complex constant")
    return expression

def check_bounded_expressions(texts):
    for text in texts:
        try:
            tree = ast.parse(text.strip().replace("^", "**"), mode="eval")
        except SyntaxError as exc:
            raise ValueError("Invalid equation syntax") from exc
        parts = list(ast.walk(tree))
        if len(parts) > 64:
            raise ValueError("Graph equations allow at most 64 syntax elements")
        for node in parts:
            if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and abs(node.value) > 1e9:
                raise ValueError("Graph equation constants must have magnitude at most 1e9")
            if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
                exponent = node.right
                if isinstance(exponent, ast.UnaryOp) and isinstance(exponent.op, (ast.USub, ast.UAdd)):
                    exponent = exponent.operand
                nested_power = any(isinstance(part, ast.Pow) for part in ast.walk(node.left))
                if nested_power or not isinstance(exponent, ast.Constant) or type(exponent.value) not in (float, int) or abs(exponent.value) > 12:
                    raise ValueError("Graph powers require literal exponents between −12 and 12")


def symbolic_analyze(expr_str: str, variable: str = "x", variables: Optional[Sequence[str]] = None, evaluate_at: Optional[Dict[str, float]] = None) -> Dict[str, Any]:
    vars_list = list(variables) if variables else [variable]
    if variable not in vars_list: vars_list.append(variable)
    expr = parse_safe_expression(expr_str, vars_list)
    sym = sp.Symbol(variable, real=True)
    deriv = sp.simplify(sp.diff(expr, sym))
    out: Dict[str, Any] = {"expression": str(expr), "variable": variable, "derivative": str(deriv), "secondDerivative": str(sp.simplify(sp.diff(deriv, sym)))}
    if evaluate_at:
        subs = {sp.Symbol(k, real=True): float(v) for k, v in evaluate_at.items()}
        out["value"] = float(expr.subs(subs).evalf())
        out["derivativeValue"] = float(deriv.subs(subs).evalf())
    return out

def solve_ode_system(rhs_expressions: Sequence[str], initial: Sequence[float], t_span: Sequence[float], parameters: Optional[Dict[str, float]] = None, samples: int = 201, method: str = "RK45", rtol: float = 1e-7, atol: float = 1e-9, max_evaluations: int | None = None) -> Dict[str, Any]:
    y0 = np.asarray(initial, dtype=float)
    n = len(y0)
    if n < 1 or n > 16 or len(rhs_expressions) != n: raise ValueError("ODE system requires 1–16 matching initial states and RHS expressions")
    params = {k: float(v) for k, v in (parameters or {}).items()}
    state_names = [f"y{i}" for i in range(n)]
    sym_args = [sp.Symbol("t", real=True)] + [sp.Symbol(k, real=True) for k in state_names] + [sp.Symbol(k, real=True) for k in params.keys()]
    compiled = [sp.lambdify(sym_args, parse_real_expression(expr, ["t", *state_names, *params.keys()]), modules="numpy") for expr in rhs_expressions]
    p_vals = [params[k] for k in params.keys()]
    t0, t1 = float(t_span[0]), float(t_span[1])
    if t1 == t0: raise ValueError("Nonzero time span required")
    t_eval = np.linspace(t0, t1, max(2, min(2000, int(samples))))
    evaluations = 0

    def derivative(t, y):
        nonlocal evaluations
        evaluations += 1
        if max_evaluations is not None and evaluations > max_evaluations:
            raise ValueError("ODE evaluation budget exhausted")
        return [float(fn(t, *y, *p_vals)) for fn in compiled]

    sol = solve_ivp(derivative, (t0, t1), y0, method=method if method in ("RK45", "Radau", "BDF", "DOP853") else "RK45", t_eval=t_eval, rtol=rtol, atol=atol)
    if not sol.success: raise RuntimeError(f"ODE solver failed: {sol.message}")
    return {"columns": ["t", *state_names], "rows": [[float(sol.t[i]), *[float(sol.y[j, i]) for j in range(n)]] for i in range(len(sol.t))], "method": method, "nfev": int(sol.nfev), "success": True}

def fit_nonlinear_model(expr_str: str, pairs: Sequence[Sequence[float]], initial_params: Dict[str, float], bounds: Optional[Dict[str, Sequence[float]]] = None, max_evaluations: int | None = None) -> Dict[str, Any]:
    arr = np.asarray(pairs, dtype=float)
    if arr.ndim != 2 or arr.shape[1] != 2 or len(arr) < max(6, len(initial_params) * 3): raise ValueError("Insufficient observations")
    p_names = list(initial_params.keys())
    p0 = np.array([float(initial_params[k]) for k in p_names], dtype=float)
    fn = sp.lambdify([sp.Symbol("x", real=True), *[sp.Symbol(k, real=True) for k in p_names]], parse_real_expression(expr_str, ["x", *p_names]), modules="numpy")
    cut = max(len(p_names) + 1, int(len(arr) * 0.75))
    train, test = arr[:cut], arr[cut:]
    lb = [float(bounds[k][0]) if bounds and k in bounds else -np.inf for k in p_names]
    ub = [float(bounds[k][1]) if bounds and k in bounds else np.inf for k in p_names]
    res = least_squares(lambda p: fn(train[:, 0], *p) - train[:, 1], p0, bounds=(lb, ub), max_nfev=max_evaluations)
    popt = res.x
    J, dof = res.jac, max(1, len(train) - len(p_names))
    s2 = float(np.sum(res.fun ** 2) / dof)
    identifiable, std_err = True, None
    try:
        cov = np.linalg.inv(J.T @ J) * s2
        std_err = {p_names[i]: float(np.sqrt(max(0.0, cov[i, i]))) for i in range(len(p_names))}
    except np.linalg.LinAlgError:
        identifiable = False
    return {
        "parameters": {p_names[i]: float(popt[i]) for i in range(len(p_names))},
        "approximateStandardErrors": std_err, "localJacobianFullRank": identifiable,
        "trainRMSE": float(np.sqrt(np.mean((fn(train[:, 0], *popt) - train[:, 1]) ** 2))),
        "holdoutRMSE": float(np.sqrt(np.mean((fn(test[:, 0], *popt) - test[:, 1]) ** 2))),
        "converged": bool(res.success), "method": "Trust-Region Reflective nonlinear least squares (75/25 holdout)",
    }
