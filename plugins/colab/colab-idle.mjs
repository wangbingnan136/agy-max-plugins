import { REMOTE_GATEWAY_SSHD_PORT } from './colab-gateway.mjs';

// Snapshot after starting the isolated gateway sshd and before any external SSH client connects.
// Any established gateway SSH socket, new process, or GPU workload keeps the runtime busy.
export const COLAB_IDLE_PROBE = `exec /usr/bin/python3 -I - "$1" "${REMOTE_GATEWAY_SSHD_PORT}" <<'PY'
import json, os, subprocess, sys
from pathlib import Path

processes = {}
for path in Path('/proc').glob('[0-9]*/stat'):
    try:
        head, tail = path.read_text().rsplit(')', 1)
        fields = tail.split()
        pid = int(path.parent.name)
        if fields[0] not in ('Z', 'X'):
            processes[pid] = (int(fields[1]), fields[19], head.split('(', 1)[1])
    except (FileNotFoundError, ProcessLookupError):
        continue

# Do not count our own shell and per-command sshd, but do count any unrelated SSH sessions.
pid = os.getpid()
while pid in processes and pid != 1:
    pid = processes.pop(pid)[0]

# The runtime's memory monitor restarts this timer continuously; it is not a workload.
current = sorted(f'{pid}:{start}:{name}' for pid, (parent, start, name) in processes.items()
                 if not (name == 'sleep' and processes.get(parent, (0, '', ''))[2] == 'oom_monitor.sh'))

def has_gateway_ssh_clients(port):
    target_hex = f'{int(port):04X}'
    for tcp_file in ('/proc/net/tcp', '/proc/net/tcp6'):
        p = Path(tcp_file)
        if not p.is_file():
            if tcp_file == '/proc/net/tcp':
                return True
            continue
        try:
            for line in p.read_text().splitlines()[1:]:
                cols = line.split()
                if len(cols) < 4:
                    continue
                local_port = cols[1].rsplit(':', 1)[-1].upper()
                state = cols[3].upper()
                if local_port == target_hex and state == '01':
                    return True
        except OSError:
            return True  # Unknown connection state must block an automatic shutdown.
    return False

mode = sys.argv[1]
gateway_port = int(sys.argv[2])
if mode == 'baseline':
    print(json.dumps(current))
else:
    known = set(json.loads(mode))
    if has_gateway_ssh_clients(gateway_port) or not set(current) <= known:
        print('busy')
    else:
        gpu = subprocess.check_output(['nvidia-smi', '--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'], text=True, timeout=5)
        tasks = subprocess.check_output(['nvidia-smi', '--query-compute-apps=pid', '--format=csv,noheader,nounits'], text=True, timeout=5)
        loads = [int(value) for value in gpu.split()]
        print('idle' if loads and max(loads) <= 5 and not tasks.strip() else 'busy')
PY`;

export function createColabIdleClock({ idleMs = 30 * 60000, maxGapMs = 3 * 60000 } = {}) {
  const observations = new Map();
  return (alias, idle, now = Date.now()) => {
    if (!idle) { observations.delete(alias); return false; }
    const previous = observations.get(alias);
    const since = previous && now >= previous.last && now - previous.last <= maxGapMs ? previous.since : now;
    observations.set(alias, { since, last: now });
    return now - since >= idleMs;
  };
}
