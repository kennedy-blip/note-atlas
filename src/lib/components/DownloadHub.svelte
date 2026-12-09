<script>
	import { onMount } from 'svelte';
	import { APK_METADATA, generateBootstrapApk } from '../engines/apkStreamGenerator.js';
	import { triggerBrowserDownload } from '../db/exporter.js';
	import { pushToast } from '../stores/settings.js';
	import QrSvg from './QrSvg.svelte';

	let origin = 'https://note-atlas.local';
	let releaseTag = APK_METADATA.releaseTag;
	let releaseUrl = APK_METADATA.releaseUrl;
	let releaseExists = false;
	let hasReleaseAsset = false;
	let releaseAssetUrl = null;
	let packageKind = 'bootstrap-archive';
	let buildSource = `Bootstrap Archive (fallback stream · tag ${releaseTag})`;
	let filename = APK_METADATA.bootstrapFilename;
	let byteSize = 0;
	let sha256 = '';
	let generatedAt = '2026-12-09T00:00:00.000Z';
	let checking = true;
	let downloading = false;

	$: qrTarget = `${origin}/download/apk?tag=${encodeURIComponent(releaseTag)}`;
	$: isRealApk = packageKind === 'ci-release-apk' || packageKind === 'github-release-apk';

	async function inspectArtifact() {
		checking = true;
		if (typeof window !== 'undefined') {
			origin = window.location.origin;
		}

		// 1. Live metadata probe (checks bundled APK + GitHub Release tag v1.0.0-build.51)
		try {
			const metaRes = await fetch(`/download/apk?meta=1&tag=${encodeURIComponent(releaseTag)}`, {
				cache: 'no-store'
			});
			if (metaRes.ok) {
				const meta = await metaRes.json();
				releaseTag = meta.releaseTag || APK_METADATA.releaseTag;
				releaseUrl = meta.releaseUrl || APK_METADATA.releaseUrl;
				releaseExists = Boolean(meta.releaseExists);
				hasReleaseAsset = Boolean(meta.hasReleaseAsset);
				releaseAssetUrl = meta.releaseAssetUrl || null;
				packageKind = meta.packageKind || 'bootstrap-archive';
				buildSource = meta.buildSource || buildSource;
				filename = meta.filename || filename;
				byteSize = Number(meta.byteSize || 0);
				sha256 = meta.sha256 || '';
				generatedAt = meta.generatedAt || generatedAt;
				if (hasReleaseAsset) {
					checking = false;
					return;
				}
			}
		} catch {
			// Static Capacitor / offline mode -> continue to local & GitHub probes below
		}

		// 2. Direct GitHub Release tag probe (handles static Capacitor builds or sandboxed proxy servers)
		try {
			const ghRes = await fetch(
				`https://api.github.com/repos/${APK_METADATA.repoSlug}/releases/tags/${encodeURIComponent(releaseTag)}`,
				{ headers: { Accept: 'application/vnd.github+json' } }
			);
			if (ghRes.ok) {
				const rel = await ghRes.json();
				const assets = Array.isArray(rel.assets) ? rel.assets : [];
				const apkAsset =
					assets.find((a) => a.name === APK_METADATA.releaseFilename) ||
					assets.find((a) => String(a.name || '').endsWith('.apk')) ||
					null;
				if (apkAsset?.browser_download_url) {
					releaseExists = true;
					hasReleaseAsset = true;
					releaseUrl = rel.html_url || releaseUrl;
					releaseAssetUrl = apkAsset.browser_download_url;
					packageKind = 'github-release-apk';
					buildSource = `GitHub Release ${releaseTag} (${apkAsset.name})`;
					filename = apkAsset.name || APK_METADATA.releaseFilename;
					byteSize = Number(apkAsset.size || 0);
					sha256 = sha256 && /^[a-f0-9]{64}$/i.test(sha256) ? sha256 : 'Published on GitHub Release';
					generatedAt = apkAsset.updated_at || rel.published_at || generatedAt;
					checking = false;
					return;
				}
			}
		} catch {
			// Offline or CORS restricted -> continue cleanly
		}

		// 2. Local static asset check (when running inside static Capacitor build)
		try {
			const res = await fetch('/downloads/note-atlas.apk.sha256', { cache: 'no-store' });
			if (res.ok) {
				const text = (await res.text()).trim();
				const digest = text.split(/\s+/)[0];
				if (/^[a-f0-9]{64}$/i.test(digest)) {
					const head = await fetch('/downloads/note-atlas.apk', { method: 'HEAD' });
					if (head.ok) {
						packageKind = 'ci-release-apk';
						releaseExists = true;
						hasReleaseAsset = true;
						buildSource = `CI Release APK (${releaseTag} · public/downloads/note-atlas.apk)`;
						filename = APK_METADATA.releaseFilename;
						byteSize = Number(head.headers.get('content-length') || 0);
						sha256 = digest.toLowerCase();
						generatedAt = head.headers.get('last-modified') || generatedAt;
						checking = false;
						return;
					}
				}
			}
		} catch {
			// Offline or no CI artifact yet -> honest bootstrap calculation
		}

		const boot = generateBootstrapApk({ originUrl: origin });
		packageKind = boot.kind;
		buildSource = `Bootstrap Archive (honest fallback · tag ${releaseTag})`;
		filename = boot.filename;
		byteSize = boot.byteLength;
		sha256 = boot.sha256;
		generatedAt = boot.generatedAt;
		checking = false;
	}

	async function oneTapDownload() {
		if (downloading) return;
		downloading = true;
		try {
			const res = await fetch(`/download/apk?tag=${encodeURIComponent(releaseTag)}`);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const blob = await res.blob();
			const srvName = res.headers.get('x-atlas-filename') || filename;
			const srvTag = res.headers.get('x-atlas-release-tag') || releaseTag;
			const srvKind = res.headers.get('x-atlas-package-kind') || packageKind;
			if (srvKind === 'bootstrap-archive' && hasReleaseAsset && releaseAssetUrl && typeof document !== 'undefined') {
				// Fallback to direct GitHub Release asset link when server proxy cannot reach CDN
				const a = document.createElement('a');
				a.href = releaseAssetUrl;
				a.download = APK_METADATA.releaseFilename;
				a.rel = 'noreferrer';
				document.body.appendChild(a);
				a.click();
				a.remove();
				pushToast(`Downloading ${APK_METADATA.releaseFilename} (${srvTag}) from GitHub Releases`, 'ok');
				return;
			}
			triggerBrowserDownload(srvName, blob, 'application/vnd.android.package-archive');
			pushToast(`Downloaded ${srvName} [${srvTag}] (${blob.size.toLocaleString()} bytes)`, 'ok');
			return;
		} catch {
			// Static / Offline Capacitor fallback via client-side Blob stream
			const boot = generateBootstrapApk({ originUrl: origin });
			triggerBrowserDownload(boot.filename, boot.bytes, 'application/vnd.android.package-archive');
			pushToast(`Downloaded offline fallback ${boot.filename} [${releaseTag}] (${boot.byteLength} bytes)`, 'ok');
		} finally {
			downloading = false;
		}
	}

	onMount(() => {
		inspectArtifact();
	});
</script>

<div class="hub-card glass-panel">
	<div class="hub-top">
		<div>
			<h3>📦 Android APK Download Hub</h3>
			<div class="badge-row">
				<span class="hub-badge" class:ci={isRealApk}>
					{packageKind === 'ci-release-apk'
						? '✔ Bundled Release APK'
						: packageKind === 'github-release-apk'
							? '✔ GitHub Release APK'
							: 'ℹ Honest Bootstrap Package'}
				</span>
				<a
					class="tag-pill"
					href={releaseUrl}
					target="_blank"
					rel="noreferrer"
					title="Open GitHub Release tag"
				>
					🏷 {releaseTag}{releaseExists ? ' (live)' : ''}
				</a>
			</div>
		</div>
		<button type="button" class="chip-btn active dl-btn" disabled={downloading} on:click={oneTapDownload}>
			{downloading ? 'Preparing APK...' : `⬇ One-Tap Download APK · ${releaseTag}`}
		</button>
	</div>

	<div class="hub-grid">
		<div class="telemetry-table">
			<div class="t-row"><span>Release Tag</span><code>{releaseTag}</code></div>
			<div class="t-row"><span>Version</span><strong>{APK_METADATA.version}</strong></div>
			<div class="t-row"><span>Package ID</span><code>{APK_METADATA.packageId}</code></div>
			<div class="t-row"><span>Android SDK</span><strong>minSdk {APK_METADATA.minSdk} / targetSdk {APK_METADATA.targetSdk}</strong></div>
			<div class="t-row"><span>Build Source</span><span>{buildSource}</span></div>
			<div class="t-row"><span>File Name</span><code>{filename}</code></div>
			<div class="t-row"><span>Exact Size</span><strong>{byteSize.toLocaleString()} bytes</strong></div>
			<div class="t-row"><span>Timestamp</span><span>{generatedAt}</span></div>
			<div class="t-row sha-row">
				<span>SHA-256</span>
				<code class="sha-code">{checking ? 'Computing...' : sha256}</code>
			</div>
		</div>

		<div class="qr-box">
			<QrSvg value={qrTarget} size={148} label={`Download Note-Atlas APK ${releaseTag} QR`} />
			<span class="qr-cap">Scan to download ({qrTarget})</span>
		</div>
	</div>
</div>

<style>
	.hub-card {
		padding: 14px;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.hub-top {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}

	.hub-top h3 {
		margin: 0 0 6px;
		font-size: 15px;
	}

	.badge-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}

	.hub-badge {
		display: inline-block;
		font-size: 11px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: rgba(246, 183, 75, 0.16);
		color: var(--warn);
	}

	.hub-badge.ci {
		background: rgba(61, 214, 140, 0.16);
		color: var(--ok);
	}

	.tag-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 11px;
		font-weight: 700;
		font-family: var(--font-mono);
		padding: 2px 9px;
		border-radius: 999px;
		border: 1px solid var(--accent);
		background: var(--accent-soft);
		color: var(--accent);
		text-decoration: none;
	}

	.tag-pill:hover {
		filter: brightness(1.1);
	}

	.dl-btn {
		padding: 7px 14px;
		font-size: 13px;
		font-weight: 700;
	}

	.hub-grid {
		display: flex;
		flex-wrap: wrap;
		gap: 14px;
		align-items: center;
	}

	.telemetry-table {
		flex: 1;
		min-width: 240px;
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 12px;
	}

	.t-row {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		padding: 3px 0;
		border-bottom: 1px dashed var(--border-hairline);
	}

	.t-row span:first-child {
		color: var(--text-muted);
		flex-shrink: 0;
	}

	.sha-row {
		flex-direction: column;
		gap: 3px;
	}

	.sha-code {
		font-size: 10.5px;
		word-break: break-all;
		color: var(--ok);
	}

	.qr-box {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
	}

	.qr-cap {
		font-size: 10.5px;
		color: var(--text-muted);
		max-width: 180px;
		text-align: center;
		word-break: break-all;
	}
</style>
