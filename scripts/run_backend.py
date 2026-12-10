#!/usr/bin/env python3
"""Launch the Reality Engine scientific backend and local HTTP bridge."""
import argparse
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from reality_engine.server import main
if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    main(parser.parse_args().port)
