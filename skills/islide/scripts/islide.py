"""Launch the CLI bundled with the iSlide Skill."""

import sys
from pathlib import Path

if sys.version_info < (3, 10):
    print('{"code":-2,"msg":"Python 3.10 or newer is required","data":null}')
    sys.exit(1)

if sys.flags.isolated or getattr(sys.flags, "safe_path", False):
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from commands.main import main

if __name__ == "__main__":
    sys.exit(main())
