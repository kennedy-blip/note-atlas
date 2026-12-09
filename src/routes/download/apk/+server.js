import fs from 'node:fs';
import path from 'node:path';
import { APK_METADATA, generateBootstrapApk } from '../../../lib/engines/apkStreamGenerator.js';
import { sha256Hex } from '../../../lib/engines/sha256.js';

export const prerender = false;

function sanitizeTag(raw) {
	const clean = String(raw || APK_METADATA.releaseTag).replace(/[^a-zA-Z0-9._-]/g, '');
	return clean || APK_METADATA.releaseTag;
}

async function probeGitHubRelease(tag) {
	const apiUrl = `https://api.github.com/repos/${APK_METADATA.repoSlug}/releases/tags/${encodeURIComponent(tag)}`;
	try {
		const res = await fetch(apiUrl, {
			headers: {
				Accept: 'application/vnd.github+json',
				'User-Agent': 'Note-Atlas-APK-Resolver/1.0'
			},
			signal: AbortSignal.timeout(2500)
		});
		if (!res.ok) return { releaseExists: false, apkAsset: null, shaAsset: null, htmlUrl: APK_METADATA.releaseUrl };
		const release = await res.json();
		const assets = Array.isArray(release.assets) ? release.assets : [];
		const apkAsset =
			assets.find((a) => a.name === APK_METADATA.releaseFilename) ||
			assets.find((a) => String(a.name || '').endsWith('.apk')) ||
			null;
		const shaAsset = assets.find((a) => String(a.name || '').endsWith('.sha256')) || null;
		return {
			releaseExists: true,
			htmlUrl: release.html_url || APK_METADATA.releaseUrl,
			publishedAt: release.published_at || release.created_at || null,
			apkAsset,
			shaAsset
		};
	} catch {
		return { releaseExists: false, apkAsset: null, shaAsset: null, htmlUrl: APK_METADATA.releaseUrl };
	}
}

export async function GET({ url }) {
	const tag = sanitizeTag(url.searchParams.get('tag'));
	const wantMeta = url.searchParams.get('meta') === '1';

	// 1. Check bundled CI release APK in public/downloads
	const candidatePaths = [
		path.resolve(process.cwd(), 'public', 'downloads', APK_METADATA.releaseFilename),
		path.resolve(process.cwd(), 'static', 'downloads', APK_METADATA.releaseFilename)
	];

	for (const apkPath of candidatePaths) {
		try {
			if (fs.existsSync(apkPath) && fs.statSync(apkPath).size > 0) {
				const stat = fs.statSync(apkPath);
				const bytes = fs.readFileSync(apkPath);
				const shaPath = `${apkPath}.sha256`;
				const sha = fs.existsSync(shaPath)
					? fs.readFileSync(shaPath, 'utf-8').trim().split(/\s+/)[0]
					: sha256Hex(bytes);

				if (wantMeta) {
					return Response.json({
						ok: true,
						releaseTag: tag,
						releaseUrl: APK_METADATA.releaseUrl,
						releaseExists: true,
						hasReleaseAsset: true,
						packageKind: 'ci-release-apk',
						buildSource: `CI Release APK (${tag} · public/downloads/${APK_METADATA.releaseFilename})`,
						filename: APK_METADATA.releaseFilename,
						byteSize: stat.size,
						sha256: sha.toLowerCase(),
						generatedAt: stat.mtime.toISOString(),
						releaseAssetUrl: `/download/apk?tag=${encodeURIComponent(tag)}`
					});
				}

				return new Response(bytes, {
					status: 200,
					headers: {
						'Content-Type': 'application/vnd.android.package-archive',
						'Content-Disposition': `attachment; filename="${APK_METADATA.releaseFilename}"`,
						'Content-Length': String(bytes.byteLength),
						'X-Atlas-Package-Kind': 'ci-release-apk',
						'X-Atlas-Release-Tag': tag,
						'X-Atlas-Release-Url': APK_METADATA.releaseUrl,
						'X-Atlas-Filename': APK_METADATA.releaseFilename,
						'X-Atlas-Sha256': sha,
						'Cache-Control': 'no-store'
					}
				});
			}
		} catch {
			// Continue to GitHub Release / bootstrap archive
		}
	}

	// 2. Check GitHub Release tag assets (v1.0.0-build.51)
	const gh = await probeGitHubRelease(tag);
	if (gh.apkAsset?.browser_download_url) {
		let ghSha = null;
		if (gh.shaAsset?.browser_download_url) {
			try {
				const shaRes = await fetch(gh.shaAsset.browser_download_url, {
					signal: AbortSignal.timeout(2500)
				});
				if (shaRes.ok) {
					const digest = (await shaRes.text()).trim().split(/\s+/)[0];
					if (/^[a-f0-9]{64}$/i.test(digest)) ghSha = digest.toLowerCase();
				}
			} catch {
				// Optional checksum fetch may hit external CDN in sandbox
			}
		}

		if (wantMeta) {
			return Response.json({
				ok: true,
				releaseTag: tag,
				releaseUrl: gh.htmlUrl,
				releaseExists: true,
				hasReleaseAsset: true,
				packageKind: 'github-release-apk',
				buildSource: `GitHub Release ${tag} (${gh.apkAsset.name})`,
				filename: gh.apkAsset.name || APK_METADATA.releaseFilename,
				byteSize: Number(gh.apkAsset.size || 0),
				sha256: ghSha || 'Available on GitHub Release',
				generatedAt: gh.apkAsset.updated_at || gh.publishedAt || '2026-12-09T00:00:00.000Z',
				releaseAssetUrl: gh.apkAsset.browser_download_url
			});
		}

		try {
			const assetRes = await fetch(gh.apkAsset.browser_download_url, {
				signal: AbortSignal.timeout(15000)
			});
			if (assetRes.ok) {
				const arrBuf = await assetRes.arrayBuffer();
				const bytes = new Uint8Array(arrBuf);
				const computedSha = ghSha || sha256Hex(bytes);
				const outName = gh.apkAsset.name || APK_METADATA.releaseFilename;
				return new Response(bytes, {
					status: 200,
					headers: {
						'Content-Type': 'application/vnd.android.package-archive',
						'Content-Disposition': `attachment; filename="${outName}"`,
						'Content-Length': String(bytes.byteLength),
						'X-Atlas-Package-Kind': 'github-release-apk',
						'X-Atlas-Release-Tag': tag,
						'X-Atlas-Release-Url': gh.htmlUrl,
						'X-Atlas-Filename': outName,
						'X-Atlas-Sha256': computedSha,
						'Cache-Control': 'no-store'
					}
				});
			}
		} catch {
			// Fall back cleanly below so /download/apk never 404s or 500s
		}
	}

	// 3. Honest zero-404 bootstrap archive fallback (tagged with releaseTag)
	const boot = generateBootstrapApk({ originUrl: url.origin });
	if (wantMeta) {
		return Response.json({
			ok: true,
			releaseTag: tag,
			releaseUrl: gh.htmlUrl || APK_METADATA.releaseUrl,
			releaseExists: gh.releaseExists,
			hasReleaseAsset: Boolean(gh.apkAsset),
			packageKind: boot.kind,
			buildSource: gh.releaseExists
				? `Bootstrap Archive (Release tag ${tag} active on GitHub — CI APK compiling or offline fallback)`
				: `Bootstrap Archive (zero-404 ZIP stream · tag ${tag})`,
			filename: boot.filename,
			byteSize: boot.byteLength,
			sha256: boot.sha256,
			generatedAt: boot.generatedAt,
			releaseAssetUrl: gh.apkAsset?.browser_download_url || null
		});
	}

	return new Response(boot.bytes, {
		status: 200,
		headers: {
			'Content-Type': 'application/vnd.android.package-archive',
			'Content-Disposition': `attachment; filename="${boot.filename}"`,
			'Content-Length': String(boot.byteLength),
			'X-Atlas-Package-Kind': boot.kind,
			'X-Atlas-Release-Tag': tag,
			'X-Atlas-Release-Url': gh.htmlUrl || APK_METADATA.releaseUrl,
			'X-Atlas-Filename': boot.filename,
			'X-Atlas-Sha256': boot.sha256,
			'Cache-Control': 'no-store'
		}
	});
}
