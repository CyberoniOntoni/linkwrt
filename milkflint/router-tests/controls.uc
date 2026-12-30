// The switch on the side of a travel router (Fan & Lights), from run-plugins.sh:
//   ucode milkflint/router-tests/controls.uc DIR      (DIR is empty)
import { access, readfile, unlink, writefile } from 'fs';
import { cursor } from 'uci';
import * as controls from '/usr/libexec/milkflint/controls.uc';

const sys = ARGV[0];
let failed = false;
function check(what, ok) {
	print(ok ? 'ok' : 'not ok', ` - ${what}\n`);
	failed = failed || !ok;
}
check('a router without a switch or lights', !controls.has_switch(sys) && !controls.lights(sys));
const keys = `${sys}/firmware/devicetree/base/gpio-keys`;
system(`mkdir -p ${keys}/button-mode ${keys}/button-reset ${sys}/class/leds/blue:run/device ${sys}/class/leds/mt76-phy0/device`);
writefile(`${keys}/button-reset/linux,code`, "\x00\x00\x01\x98");
writefile(`${sys}/class/leds/mt76-phy0/device/uevent`, 'OF_COMPATIBLE_0=mediatek,mt7986-wmac\n');
check('a button to press and the light of a Wi-Fi card do not count', !controls.has_switch(sys) && !controls.lights(sys));
writefile(`${keys}/button-mode/linux,code`, "\x00\x00\x01\x00");
writefile(`${keys}/button-mode/linux,input-type`, "\x00\x00\x00\x05");
writefile(`${sys}/class/leds/blue:run/device/uevent`, 'OF_COMPATIBLE_0=gpio-leds\n');
check('the switch and the lights of a Beryl', controls.has_switch(sys) && controls.lights(sys));

// a VPN as Send Through a VPN saves it, two guest networks with one off by choice, and a hotel's Wi-Fi
const before = {};
for (let config in [ 'network', 'firewall', 'wireless', 'sqm', 'milkflint', 'system' ])
	before[config] = readfile(`/etc/config/${config}`);
writefile('/etc/config/network', `config interface 'lan'
config interface 'wg_out'
	option proto 'wireguard'
config wireguard_wg_out 'wg_out_server'
	option public_key 'x'
config rule 'wg_out_main'
	option priority '900'
config rule6 'wg_out_kill6'
	option priority '902'
config rule 'mine'
	option priority '10'
`);
writefile('/etc/config/firewall', `config zone 'wg_out'
	option name 'wg_out'
config rule 'wg_out_leak_lan'
	option target 'DROP'
config rule 'mine'
	option target 'DROP'
`);
writefile('/etc/config/sqm', `config queue 'wg_out'
	option enabled '1'
config queue 'eth1'
	option enabled '0'
`);
writefile('/etc/config/wireless', `config wifi-iface 'home'
	option mode 'ap'
	option network 'lan'
config wifi-iface 'g1'
	option mode 'ap'
	option network 'guest'
config wifi-iface 'g2'
	option mode 'ap'
	option network 'guest2'
	option disabled '1'
config wifi-iface 'hotel'
	option mode 'sta'
	option network 'wwan'
`);
const all = () => join('', map([ 'network', 'firewall', 'sqm', 'wireless' ], (c) => { const u = cursor(), out = []; u.foreach(c, null, (s) => push(out, sprintf('%J', s))); return join('\n', out); }));
const off = (c, s, o) => cursor().get(c, s, o);
const whole = all();
check('all four can be chosen', sprintf('%J', controls.choices()) == sprintf('%J', { vpn: true, guest: true, wifi: true, lights: controls.lights() }));

controls.turn('vpn', false);
check('the VPN is off, with every part of it', !controls.is_on('vpn') && off('network', 'wg_out_main', 'disabled') == '1' && off('network', 'wg_out_kill6', 'disabled') == '1' &&
	off('firewall', 'wg_out', 'enabled') == '0' && off('firewall', 'wg_out_leak_lan', 'enabled') == '0' && off('sqm', 'wg_out', 'enabled') == '0');
check('and nothing else', off('network', 'mine', 'disabled') == null && off('firewall', 'mine', 'enabled') == null && off('network', 'wg_out_server', 'disabled') == null);
controls.turn('vpn', true);
check('and on again, all as before', controls.is_on('vpn') && all() == whole);

controls.turn('guest', false);
check('guest Wi-Fi is off, and the own one not', !controls.is_on('guest') && off('wireless', 'home', 'disabled') == null);
controls.turn('guest', true);
check('and on again, without the one that was off by choice', all() == whole);

controls.turn('wifi', false);
check('all Wi-Fi is off, but not the way to the hotel', !controls.is_on('wifi') && off('wireless', 'hotel', 'disabled') == null);
controls.turn('wifi', false);
controls.turn('wifi', true);
check('and on again after two times off', all() == whole);

controls.save('vpn', false);
unlink('/tmp/milkflint-switch');
check('a side that is not known changes nothing', controls.wanted() == null);
controls.remember('released; reboot');
check('no other word is a side', controls.side() == null);
const button = (action, type) => system(`ACTION=${action} TYPE=${type} BUTTON=BTN_0 sh /etc/rc.button/BTN_0`);
unlink('/tmp/milkflint-switch-ready');
button('released', 'switch');
check('early at a start the switch only tells its side', controls.side() == 'released' && controls.is_on('vpn'));
writefile('/tmp/milkflint-switch-ready', '');
system('/usr/libexec/milkflint/side-switch now');
check('and it counts when the router is ready', !controls.is_on('vpn'));
button('pressed', 'switch');
check('moved: the VPN comes on', controls.is_on('vpn') && all() == whole);
button('released', '');
check('a button to press does nothing here', controls.is_on('vpn'));
controls.save('vpn', true);
system('/usr/libexec/milkflint/side-switch now');
check('with the sides swapped it is off', !controls.is_on('vpn'));

// The lights that show the connection: one look of the script, with lights and requests of our own.
check('the choice is kept', controls.set_connection(true) && controls.connection_on() && controls.set_connection(false) && !controls.connection_on());
const leds = map([ 'white:system', 'blue:run' ], (name) => `${sys}/class/leds/${name}`);
check('one light alone cannot show the connection', !controls.case_lights(sys));
system(`mkdir -p ${leds[0]} ${sys}/bin /tmp/milkflint`);
check('a white and a blue one can', join(' ', controls.case_lights(sys)) == join(' ', leds));
for (let file in [ 'connection', 'controls.uc' ]) {
	let text = readfile(`/usr/libexec/milkflint/${file}`);
	for (let from, to in { "'/sys'": `'${sys}'`, '/usr/libexec/milkflint/controls.uc': `${sys}/controls.uc`, '/etc/diag.sh': `${sys}/diag.sh` })
		text = replace(text, from, to);
	writefile(`${sys}/${file}`, text);
}
writefile(`${sys}/diag.sh`, `set_state() { [ $1 = done ] && echo 1 > ${leds[0]}/brightness; }\n`);
writefile(`${sys}/bin/curl`, `#!/bin/sh\necho "$*" >> ${sys}/asked\ncase "$*" in *if!wg_out*) exit $TUNNEL ;; esac\nexit $DIRECT\n`);
system(`chmod +x ${sys}/bin/curl`);
const put = (led, trigger, value) => {
	writefile(led + '/trigger', trigger == 'timer' ? 'none [timer]\n' : '[none] timer\n');
	writefile(led + (trigger == 'timer' ? '/delay_on' : '/brightness'), `${value}\n`);
};
const look = (tunnel, direct, ping, stop) => {
	unlink(`${sys}/asked`);
	writefile('/tmp/milkflint/netquality.json', sprintf('%J', { targets: { internet: ping == 'home' ? '192.0.2.5' : '1.1.1.1' }, samples: [ { t: time() - (ping == 'old' ? 60 : 0), internet: ping ? 9 : null } ] }));
	system(`PATH=${sys}/bin:$PATH TUNNEL=${tunnel ? 0 : 28} DIRECT=${direct ? 0 : 28} ucode ${sys}/connection & sleep 1; kill ${stop ?? '-KILL'} $!; wait $! 2>/dev/null`);
	// what the kernel makes of a new trigger
	for (let led in leds) {
		const trigger = readfile(led + '/trigger');
		if (index(trigger, '[') < 0)
			put(led, trigger, trigger == 'timer' ? 500 : readfile(led + '/brightness'));
	}
	return controls.shown(leds);
};
const asked = () => access(`${sys}/asked`);
const vpn = (on, kill) => {
	const u = cursor();
	u.set('network', 'wg_out', 'disabled', on ? '0' : '1');
	u.set('network', 'wg_out_kill', 'rule');
	u.set('network', 'wg_out_kill', 'disabled', kill ? '0' : '1');
	u.commit('network');
};
put(leds[0], 'none', 1);
put(leds[1], 'none', 0);
vpn(false, false);
check('white: internet without the VPN', look(true, false, true) == '1 0' && !asked());
check('white: a network that answers no ping', look(true, true, false) == '1 0');
check('white blinks: no internet', look(true, false, false) == '500 0');
check('an old ping does not count', look(true, false, 'old') == '500 0');
check('a ping to a server at home does not count', look(true, false, 'home') == '500 0');
vpn(true, true);
check('blue: internet through the VPN', look(true, false, false) == '0 1');
check('blue blinks: the kill switch holds the devices back', look(false, false, true) == '0 500');
check('white blinks: no internet, and so no VPN', look(false, false, false) == '500 0');
check('blue again, after the script was killed', look(true, true, true) == '0 1');
vpn(true, false);
check('blue blinks: the VPN is dead, and the devices still go into it', look(false, true, true) == '0 500');
writefile(`${sys}/bin/ip`, "#!/bin/sh\necho '899: from all fwmark 0x10000000/0xf0000000 lookup main'\n");
system(`chmod +x ${sys}/bin/ip`);
writefile('/tmp/milkflint-vpn-fallthrough', '1\n');
check('white: the devices go around the VPN, also when it answers again', look(true, true, true) == '1 0');
unlink('/tmp/milkflint-vpn-fallthrough');
put(leds[0], 'none', 0);
check('dark lights stay dark, and nothing is asked', !look(true, true, true) && trim(readfile(leds[1] + '/brightness')) == '0' && !asked());
put(leds[1], 'timer', 200);
check('the sign of an upgrade stays', !look(true, true, true, '-TERM') && trim(readfile(leds[1] + '/delay_on')) == '200');
vpn(true, true);
put(leds[1], 'timer', 500);
check('a stop gives the lights back', look(false, true, true, '-TERM') == '1 0');
writefile('/etc/config/system', "config led\n\toption sysfs 'blue:run'\n");
check('a light with a job of its own is not used', !controls.case_lights(sys));

for (let config, text in before)
	if (text != null)
		writefile(`/etc/config/${config}`, text);
	else
		unlink(`/etc/config/${config}`);
unlink('/tmp/milkflint-switch');
unlink('/tmp/milkflint-switch-ready');
exit(failed ? 1 : 0);
