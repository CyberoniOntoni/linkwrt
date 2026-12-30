// Media libraries: folders that TVs can play with DLNA. The USB sharing page (rpcd.uc), the
// script that formats a disk and the hotplug script use this.
'use strict';

import { chmod, lstat } from 'fs';
import { cursor } from 'uci';
import { mounted_fs } from '/usr/libexec/milkflint/usb-disk.uc';

// All media libraries, also the paused ones.
export function media_libraries() {
	const c = cursor();
	const out = [];
	c.foreach('milkflint', 'usb_media', function(s) {
		const disk = match(s.path, /^\/mnt\/usb-([^\/]+)$/s);
		push(out, {
			section: s['.name'],
			// The last folder, or the name of the disk.
			name: disk ? c.get('fstab', 'mf_usb_' + disk[1], 'disk_name') || 'USB disk' : split(s.path, '/')[-1],
			path: s.path,
			paused: +(s.paused_at ?? 0),
		});
	});
	return out;
};

// MiniDLNA is not root. On ext4, a folder that the page made can be for root only. So this opens
// the folder, and the way to it from the disk. The files in it keep their rights.
function let_in(path) {
	const parts = split(path, '/');
	for (let n = 3; n <= length(parts); n++) {
		const folder = join('/', slice(parts, 0, n));
		const info = lstat(folder);
		const rights = n == length(parts) ? 0o055 : 0o011;
		if (info?.type != 'directory')
			return;
		if ((info.mode & rights) != rights)
			chmod(folder, (info.mode & 0o7777) | rights);
	}
}

// MiniDLNA gets the folders that are not paused and whose disk is mounted. It looks for them
// only when it starts. Without a folder it does not run.
export function apply_media() {
	const dirs = map(filter(media_libraries(), (m) => !m.paused && mounted_fs(m.path) != ''), (m) => m.path);
	const c = cursor();
	c.set('minidlna', 'config', 'minidlna');
	c.set('minidlna', 'config', 'enabled', length(dirs) ? '1' : '0');
	if (length(dirs)) {
		// not root: it reads files of any origin, and answers everyone on the network
		c.set('minidlna', 'config', 'user', 'minidlna');
		c.set('minidlna', 'config', 'friendly_name', 'LinkWRT');
		c.set('minidlna', 'config', 'interface', 'br-lan');
		c.set('minidlna', 'config', 'port', '8200');
		c.set('minidlna', 'config', 'inotify', '1');
		c.set('minidlna', 'config', 'media_dir', dirs);
	}
	c.commit('minidlna');
	// its list of films, of a version that ran as root
	map(dirs, let_in);
	if (length(dirs))
		system('chown -R minidlna:minidlna /var/run/minidlna 2>/dev/null');
	for (let action in length(dirs) ? [ 'enable', 'restart' ] : [ 'stop', 'disable' ])
		system(`/etc/init.d/minidlna ${action} >/dev/null 2>&1`);
};
