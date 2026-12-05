import os
import tempfile

# Isolate tests from the real data folder (must run before nselab.config is imported).
os.environ["NSELAB_DATA_DIR"] = tempfile.mkdtemp(prefix="nselab-test-")
