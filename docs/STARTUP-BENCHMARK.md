# Paired startup benchmark

Compare the pinned PR base and tested merge revision on the same CI runner.
The startup workflow uses the same lockfiles, Node 24, Chromium, local MongoDB
and Firebase emulator for both, with a fresh synthetic account per block and
three cold runs each of Dashboard, Subjects and Progress. Desktop runs
base/candidate/candidate/base; mobile reverses that order and uses 4x CPU
throttling. Both retain the existing local network and blocked external
origins. Each route has six observations per revision per device.

The startup-specific measurement records the first animation-frame
observation of seeded task/subject/note-count DOM content after loading.
It excludes Playwright polling delay but is not LCP or an exact painted
frame; it adds the same small readiness check to both revisions. The probe
also requires exactly one successful authoritative bundle request and records
its start and end, script work and JavaScript bytes. Comparison logs contain
all samples, medians and ranges (including regressions). Do not combine
these with the older full-route observation timing or claim a speedup from
pre-API timing alone.

The primary endpoint is routeReadyMs; beforeBundleMs and bundleMs are
diagnostic. Separate real network, auth, large datasets, warm navigation and
production browser measurements are still needed. A successful workflow
means comparable data was collected, not that the candidate was faster.
