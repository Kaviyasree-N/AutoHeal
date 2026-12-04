import sys

if __name__ == "__main__":
    print("ERROR: Unrecognized hardware calibration checksum mismatch 0xDEADBEEF", file=sys.stderr, flush=True)
    sys.exit(42)
