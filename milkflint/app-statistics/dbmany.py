"""Fills an empty file of nlbwmon with rows of ten devices, by port or by
application, each at many addresses.

dbmany.py <file.db.gz> <rows> <ports|names>
"""
import gzip, struct, sys

path, count, kind = sys.argv[1], int(sys.argv[2]), sys.argv[3]
with gzip.open(path) as file:
    head = bytearray(file.read())
assert head[4:8] == bytes(4), "not empty"
head[4:8] = struct.pack(">I", count)
rows = []
for i in range(count):
    proto, port = (255, 100 + i % 5) if kind == "names" else (6, (443, 80, 53, 22, 25)[i % 5])
    mac = bytes([2, 0, 0, 0, 0, i // 5 % 10])
    address = struct.pack(">HHIQ", 0x2001, 0xDB8, 0, i // 5)
    rows.append(struct.pack(">BBH4x6s2x16s5Q", 10, proto, port, mac, address, 1, 1, 100 + i * 7919 % 9973, 1, 1000))
with gzip.open(path, "wb") as file:
    file.write(bytes(head) + b"".join(rows))
