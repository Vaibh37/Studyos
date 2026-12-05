"""Linux-only benchmark supervisor; counts the server and reaped descendants."""
import json
import resource
import subprocess
import sys

if sys.platform != "linux" or len(sys.argv) < 3:
    raise SystemExit("usage on Linux: process-usage.py output.json command [args]")
result = subprocess.run(sys.argv[2:], check=False)
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
with open(sys.argv[1], "w", encoding="utf-8") as output:
    json.dump({"userSeconds": usage.ru_utime, "systemSeconds": usage.ru_stime,
               "maxProcessRssKiB": usage.ru_maxrss}, output)
raise SystemExit(result.returncode)
