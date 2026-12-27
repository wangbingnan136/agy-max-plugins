// Only creates the chosen Drive folder and a clean ~/workspace symlink when Drive is enabled.
export const COLAB_WORKSPACE_PREP = String.raw`python3 - "$1" <<'PY'
import sys
from pathlib import Path

root = Path(sys.argv[1])
home = Path.home()
root.mkdir(parents=True, exist_ok=True)

destination = home / 'workspace'
if destination.is_symlink():
    if destination.readlink() != root:
        raise RuntimeError(f'{destination} already points elsewhere')
elif destination.exists():
    destination.rmdir()  # Only replace an empty directory; never overwrite user files.
    destination.symlink_to(root, target_is_directory=True)
else:
    destination.symlink_to(root, target_is_directory=True)

print('AGY_WORKSPACE_READY')
PY`;
