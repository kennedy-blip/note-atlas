/**
 * NOTE-ATLAS Bootstrap APK Stream Generator.
 * Produces a real, ZIP-spec-compliant archive (CRC-32, Local File Headers,
 * Central Directory, EOCD) honestly labelled as `note-atlas-bootstrap.apk`
 * when a CI-compiled native Release APK artifact is not bundled.
 */

import { crc32, sha256Hex } from './sha256.js';

const encoder = new TextEncoder();

export const APK_METADATA = {
	version: '1.0.0-build.51',
	releaseTag: 'v1.0.0-build.51',
	repoSlug: 'kennedy-blip/note-atlas',
	releaseUrl: 'https://github.com/kennedy-blip/note-atlas/releases/tag/v1.0.0-build.51',
	releaseApkUrl: 'https://github.com/kennedy-blip/note-atlas/releases/download/v1.0.0-build.51/note-atlas.apk',
	releaseShaUrl: 'https://github.com/kennedy-blip/note-atlas/releases/download/v1.0.0-build.51/note-atlas.apk.sha256',
	packageId: 'com.noteatlas.app',
	minSdk: 24,
	targetSdk: 34,
	bootstrapFilename: 'note-atlas-bootstrap.apk',
	releaseFilename: 'note-atlas.apk'
};

function dosDateTime(date = new Date('2026-12-09T00:00:00Z')) {
	const year = Math.max(1980, date.getUTCFullYear());
	const dosTime =
		((date.getUTCHours() & 0x1f) << 11) |
		((date.getUTCMinutes() & 0x3f) << 5) |
		((date.getUTCSeconds() >> 1) & 0x1f);
	const dosDate =
		(((year - 1980) & 0x7f) << 9) |
		(((date.getUTCMonth() + 1) & 0x0f) << 5) |
		(date.getUTCDate() & 0x1f);
	return { dosTime, dosDate };
}

/**
 * Build a valid ZIP archive byte array (`Uint8Array`) from `{ name, content }` entries.
 * @param {Array<{ name: string, content: string | Uint8Array }>} entries
 * @returns {Uint8Array}
 */
export function buildZipArchive(entries) {
	const { dosTime, dosDate } = dosDateTime();
	const localChunks = [];
	const centralRecords = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = encoder.encode(entry.name);
		const dataBytes = typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
		const crc = crc32(dataBytes);
		const size = dataBytes.length;

		// Local File Header (30 bytes + name)
		const lfh = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(lfh.buffer);
		lv.setUint32(0, 0x04034b50, true); // local header signature
		lv.setUint16(4, 20, true); // version needed 2.0
		lv.setUint16(6, 0x0800, true); // UTF-8 flag
		lv.setUint16(8, 0, true); // compression 0 = STORE
		lv.setUint16(10, dosTime, true);
		lv.setUint16(12, dosDate, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, size, true);
		lv.setUint32(22, size, true);
		lv.setUint16(26, nameBytes.length, true);
		lv.setUint16(28, 0, true);
		lfh.set(nameBytes, 30);

		localChunks.push(lfh, dataBytes);

		// Central Directory Header (46 bytes + name)
		const cdh = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(cdh.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true); // version made by
		cv.setUint16(6, 20, true); // version needed
		cv.setUint16(8, 0x0800, true); // UTF-8
		cv.setUint16(10, 0, true); // STORE
		cv.setUint16(12, dosTime, true);
		cv.setUint16(14, dosDate, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, size, true);
		cv.setUint32(24, size, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint16(30, 0, true);
		cv.setUint16(32, 0, true);
		cv.setUint16(34, 0, true);
		cv.setUint16(36, 0, true);
		cv.setUint32(38, 0, true);
		cv.setUint32(42, offset, true); // relative offset of local header
		cdh.set(nameBytes, 46);

		centralRecords.push(cdh);
		offset += lfh.length + size;
	}

	const cdOffset = offset;
	let cdSize = 0;
	for (const rec of centralRecords) cdSize += rec.length;

	// End of Central Directory Record (22 bytes)
	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(4, 0, true);
	ev.setUint16(6, 0, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, cdOffset, true);
	ev.setUint16(20, 0, true);

	const totalLen = offset + cdSize + eocd.length;
	const out = new Uint8Array(totalLen);
	let cursor = 0;
	for (const chunk of localChunks) {
		out.set(chunk, cursor);
		cursor += chunk.length;
	}
	for (const rec of centralRecords) {
		out.set(rec, cursor);
		cursor += rec.length;
	}
	out.set(eocd, cursor);
	return out;
}

/**
 * Generate the honest bootstrap APK package bytes + SHA-256 telemetry.
 */
export function generateBootstrapApk({ originUrl = 'https://note-atlas.local' } = {}) {
	const readme = [
		'NOTE-ATLAS ANDROID BOOTSTRAP ARCHIVE',
		'===================================',
		`Package ID : ${APK_METADATA.packageId}`,
		`Version    : ${APK_METADATA.version}`,
		`Target SDK : minSdk ${APK_METADATA.minSdk} / targetSdk ${APK_METADATA.targetSdk}`,
		'',
		'HONEST PACKAGE NOTICE:',
		'This archive is an install-bootstrap / offline verification package streamed',
		'by Note-Atlas because a CI-compiled native Android release APK is not yet',
		'present in public/downloads/note-atlas.apk.',
		'',
		'To compile and bundle the full native Android APK with Kotlin Capacitor plugins',
		'(AtlasFocusPlugin + AtlasHapticsPlugin):',
		'  1. Run GitHub Actions workflow: .github/workflows/build-and-bundle-apk.yml',
		'  2. Or locally:',
		'     BUILD_TARGET=capacitor npm run build && npx cap sync android',
		'     cd android && ./gradlew assembleRelease',
		'',
		'Or install immediately as an offline PWA from:',
		`  ${originUrl}`
	].join('\n');

	const shortcut = JSON.stringify(
		{
			appName: 'Note-Atlas',
			packageId: APK_METADATA.packageId,
			version: APK_METADATA.version,
			releaseTag: APK_METADATA.releaseTag,
			releaseUrl: APK_METADATA.releaseUrl,
			minSdk: APK_METADATA.minSdk,
			targetSdk: APK_METADATA.targetSdk,
			launchUrl: originUrl,
			offlineFirst: true,
			plugins: ['AtlasFocusPlugin', 'AtlasHapticsPlugin', 'AtlasVaultPlugin', 'AtlasScanPlugin']
		},
		null,
		2
	);

	const manifestMf = [
		'Manifest-Version: 1.0',
		'Created-By: NOTE-ATLAS Bootstrap Stream Generator (Day 51)',
		`Implementation-Title: ${APK_METADATA.packageId}`,
		`Implementation-Version: ${APK_METADATA.version}`,
		`Release-Tag: ${APK_METADATA.releaseTag}`,
		'Package-Kind: bootstrap-archive',
		''
	].join('\r\n');

	const checksumManifest = JSON.stringify(
		{
			packageId: APK_METADATA.packageId,
			version: APK_METADATA.version,
			releaseTag: APK_METADATA.releaseTag,
			releaseUrl: APK_METADATA.releaseUrl,
			kind: 'bootstrap-archive',
			honestLabel: 'Bootstrap Archive (CI Release APK not yet bundled)',
			files: {
				'README-INSTALL.txt': sha256Hex(readme),
				'note-atlas-shortcut.json': sha256Hex(shortcut),
				'META-INF/MANIFEST.MF': sha256Hex(manifestMf)
			}
		},
		null,
		2
	);

	const bytes = buildZipArchive([
		{ name: 'META-INF/MANIFEST.MF', content: manifestMf },
		{ name: 'README-INSTALL.txt', content: readme },
		{ name: 'note-atlas-shortcut.json', content: shortcut },
		{ name: 'checksum-manifest.json', content: checksumManifest }
	]);

	const sha256 = sha256Hex(bytes);
	return {
		filename: APK_METADATA.bootstrapFilename,
		kind: 'bootstrap-archive',
		releaseTag: APK_METADATA.releaseTag,
		releaseUrl: APK_METADATA.releaseUrl,
		bytes,
		byteLength: bytes.length,
		sha256,
		generatedAt: '2026-12-09T00:00:00.000Z'
	};
}
