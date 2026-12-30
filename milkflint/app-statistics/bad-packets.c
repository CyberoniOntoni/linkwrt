/* Packets that nDPI 6.1 reads or frees wrongly without the patches of milkflint-apps.
 *
 * Needs nDPI's library built with -fsanitize=address,undefined:
 *   clang -g -fsanitize=address,undefined -fno-sanitize=alignment -I<nDPI>/src/include \
 *     -o bad-packets bad-packets.c <nDPI>/src/lib/libndpi.a -lm -lpthread && ./bad-packets
 */
#define main detector_main
#include "../../package/milkflint/milkflint-apps/src/milkflint-apps.c"
#undef main

static void send_one(uint32_t id, uint8_t proto, uint16_t from, uint16_t to, const void *data, size_t n)
{
	size_t head = proto == IPPROTO_UDP ? 28 : 40, len = head + n;
	uint8_t *p = calloc(1, len);	/* its own block: one byte too far is seen */

	p[0] = 0x45; p[2] = len >> 8; p[3] = len; p[8] = 64; p[9] = proto;
	p[12] = 192; p[13] = 168; p[15] = 2; p[16] = 1; p[17] = 2; p[18] = 3; p[19] = 4;
	p[20] = from >> 8; p[21] = from; p[22] = to >> 8; p[23] = to;
	if (proto == IPPROTO_UDP) {
		p[24] = (8 + n) >> 8; p[25] = 8 + n;
	} else {
		p[27] = 1; p[32] = 5 << 4; p[33] = 0x18; p[34] = 0x20;
	}
	memcpy(p + head, data, n);
	packet(id, false, p, len, 1000);
	free(p);
}

static void end_case(const char *name)
{
	while (oldest)
		give_up(oldest);
	n_pending = 0;
	printf("%s: ok\n", name);
	fflush(stdout);
}

int main(int argc, char **argv)
{
	/* a Kerberos request of victimp$ with a second, wrong version (nDPI's pocs.pcapng) */
	static const uint8_t krb[] = {
		0x6a, 0x3d, 0x30, 0x3b, 0xa1, 0x03, 0x02, 0x01, 0x05, 0xa2, 0x03, 0x02,
		0x01, 0x0a, 0xa4, 0x2a, 0x30, 0x28, 0xa1, 0x15, 0x30, 0x13, 0xa0, 0x03,
		0x02, 0x01, 0x01, 0xa1, 0x0c, 0x30, 0x0a, 0x1b, 0x08, 0x76, 0x69, 0x63,
		0x74, 0x69, 0x6d, 0x70, 0x24, 0xa2, 0x0f, 0x1b, 0x0d, 0x52, 0x45, 0x41,
		0x4c, 0x4d, 0x2e, 0x45, 0x58, 0x41, 0x4d, 0x50, 0x4c, 0x45, 0xa1, 0x03,
		0x02, 0x01, 0x02,
	};
	uint8_t turn[4068] = { 0 };
	int only = argc > 1 ? atoi(argv[1]) : 0;

	sock_name = "none";
	start_ndpi();

	/* nDPI ca9d8191 and b9251f91: SoftEther's reader of a name and its value */
	if (!only || only == 1) {
		send_one(1, IPPROTO_UDP, 12453, 5003, "IP=1.2.3.4,PORT=500", 19);
		send_one(1, IPPROTO_UDP, 12453, 5003, "\0\0\0\1\0\0\0\1h", 9);
		end_case("SoftEther, a name of no bytes");
	}
	if (!only || only == 2) {
		send_one(2, IPPROTO_UDP, 12453, 5003, "IP=1.2.3.4,PORT=500", 19);
		send_one(2, IPPROTO_UDP, 12453, 5003, "\0\0\0\1\0\0\0\5host_", 13);
		end_case("SoftEther, a name cut short");
	}

	/* no more than snaplen 4096 comes here, so this deep and no deeper */
	if (!only || only == 3) {
		uint8_t stun[20] = { 0, 3, 0, 0, 0x21, 0x12, 0xa4, 0x42, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 };
		for (size_t i = 0; i + 4 <= sizeof(turn); i += 4) {
			size_t left = sizeof(turn) - i - 4;
			turn[i] = 0x40; turn[i + 2] = left >> 8; turn[i + 3] = left;
		}
		send_one(3, IPPROTO_UDP, 50000, 3478, stun, sizeof(stun));
		send_one(3, IPPROTO_UDP, 50000, 3478, turn, sizeof(turn));
		end_case("STUN, 1000 messages inside each other");
	}
	/* nDPI 4eec73db: Kerberos left a name where SIP keeps a pointer, and nDPI freed it */
	if (!only || only == 4) {
		static const char sip[] = "INVITE sip:a@example.com SIP/2.0\r\n"
			"From: <sip:b@example.com>\r\nTo: <sip:a@example.com>\r\n\r\n";

		send_one(4, IPPROTO_UDP, 88, 5060, krb, sizeof(krb));
		send_one(4, IPPROTO_UDP, 88, 5060, sip, sizeof(sip) - 1);
		end_case("Kerberos, then SIP");
	}
	return 0;
}
