"""How many rows of applications (protocol 255) a file of nlbwmon has, or "all" of its rows."""
import gzip, struct, sys

ROW = 72
data = open(sys.argv[1], "rb").read()
data = gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data
rows = data[len(data) - ROW * struct.unpack(">I", data[4:8])[0]:]
print(sum(sys.argv[2:] == ["all"] or rows[i + 1] == 255 for i in range(0, len(rows), ROW)))
