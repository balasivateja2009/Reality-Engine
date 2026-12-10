"""Opt-in probe of an already installed local model; no downloads or hosted calls."""
import argparse
import json

from reality_engine.ai_orchestrator import AIOrchestrator
from reality_engine.providers import Connection
from reality_engine.world import WorldSession, build_world_template


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("model")
    parser.add_argument("--endpoint", default="http://127.0.0.1:11434")
    parser.add_argument("--attempts", type=int, choices=(1, 2), default=2)
    args = parser.parse_args()
    config = {"endpoint": args.endpoint, "model": args.model}
    if not Connection("ollama", config).probe()["modelAvailable"]:
        raise SystemExit("Install the model locally and select its exact model ID.")
    session = WorldSession(build_world_template("empty_grid"))
    engine = AIOrchestrator(session)
    objective = (
        "Design a two-stage external reduction on parallel +Y shafts. Use three shaft centers at x=0, "
        "x=0.30 and x=0.66 meters, all z=0. Use module 0.01 m and width 0.05 m. Put a 20-tooth input "
        "gear and 40-tooth intermediate gear at y=1; on the same intermediate shaft at y=1.1 place "
        "a 24-tooth gear meshing with a 48-tooth output gear at y=1.1. Each gear has measured input "
        "mass specified by me for this exercise: 0.4, 0.6, 0.3, 0.8 kg respectively. Use a "
        "6 V motor with 2 ohm resistance, 0.08 H inductance, and 0.16 SI motor constant. "
        "Give the input 0.04 N m s/rad damping and simulate 1 second. Construct and run a named "
        "rotary drive experiment. Use exactly four new gear entities and three relationships, without "
        "patterns or decorative entities. Declare the experiment in the same composition. "
        "Do not invent tooth-contact results."
    )
    feedback = None
    for attempt in range(args.attempts):
        try:
            plan = engine.plan_with_provider(objective, "ollama", connection=config, feedback=feedback)
            response = engine.execute_envelope(plan)
            active = [r for r in response["results"] if r.get("result", {}).get("ratios")]
            if not active:
                raise ValueError("A successful named experiment with ratio diagnostics is required.")
            solved = active[-1]["result"]
            if sorted(solved["ratios"].values()) != [-0.5, -0.5, 0.25, 1.0]:
                raise ValueError(f"Unexpected stage ratios {solved['ratios']}")
            print(json.dumps({"attempts": attempt+1, "model": args.model, "summary": plan["summary"],
                              "ratios": solved["ratios"], "diagnostics": solved["diagnostics"]}, indent=2))
            return
        except ValueError as exc:
            feedback = str(exc)[:1000]
            print(f"Attempt {attempt+1}: {feedback}", flush=True)
    raise SystemExit(f"The installed model did not complete this unseen drive within {args.attempts} attempt(s).")


if __name__ == "__main__":
    main()
