import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const IGNORE_DIRS = new Set(['node_modules', '.git', '.svelte-kit', 'build', '.vercel', 'dist', '__pycache__', '.venv']);

const BUCKETS = {
	Svelte: { ext: new Set(['.svelte']), color: '#ff3e00', bytes: 0, files: 0 },
	JavaScript: { ext: new Set(['.js', '.mjs']), color: '#f7df1e', bytes: 0, files: 0 },
	Python: { ext: new Set(['.py']), color: '#3776ab', bytes: 0, files: 0 },
	Kotlin: { ext: new Set(['.kt']), color: '#7f52ff', bytes: 0, files: 0 },
	GLSL: { ext: new Set(['.glsl']), color: '#5586a4', bytes: 0, files: 0 },
	CSS: { ext: new Set(['.css']), color: '#264de4', bytes: 0, files: 0 }
};

const violations = [];

function walk(dir) {
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		if (IGNORE_DIRS.has(entry.name)) continue;
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			walk(full);
			continue;
		}

		const rel = path.relative(ROOT, full);
		const ext = path.extname(entry.name).toLowerCase();

		if (
			rel.startsWith('android/app/src/main/assets/public/') ||
			rel.startsWith('android/capacitor-cordova-android-plugins/')
		) {
			continue;
		}

		if (ext === '.ts' || ext === '.tsx' || entry.name === 'tsconfig.json') {
			violations.push(`Forbidden TypeScript artifact: ${rel}`);
		}

		if (ext === '.svelte') {
			const content = fs.readFileSync(full, 'utf-8');
			if (/lang\s*=\s*["']ts["']/i.test(content)) {
				violations.push(`Forbidden <script lang="ts"> in ${rel}`);
			}
		}

		const inSourceTree =
			rel.startsWith('src/') ||
			rel.startsWith('python_atlas/') ||
			rel.startsWith('api/') ||
			rel.startsWith('android/');
		if (!inSourceTree) continue;

		const size = fs.statSync(full).size;
		for (const bucket of Object.values(BUCKETS)) {
			if (bucket.ext.has(ext)) {
				bucket.bytes += size;
				bucket.files += 1;
				break;
			}
		}
	}
}

walk(ROOT);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));
for (const depGroup of ['dependencies', 'devDependencies', 'peerDependencies']) {
	const group = pkg[depGroup] || {};
	for (const name of Object.keys(group)) {
		if (name === 'typescript' || name.startsWith('@types/')) {
			violations.push(`Forbidden TypeScript dependency in ${depGroup}: ${name}`);
		}
	}
}

if (violations.length > 0) {
	console.error('ZERO-TYPESCRIPT CHECK FAILED:');
	for (const v of violations) console.error('  -', v);
	process.exit(1);
}

const totalBytes = Object.values(BUCKETS).reduce((s, b) => s + b.bytes, 0) || 1;
const breakdown = Object.entries(BUCKETS).map(([language, info]) => ({
	language,
	color: info.color,
	files: info.files,
	bytes: info.bytes,
	pct: Number(((info.bytes / totalBytes) * 100).toFixed(2))
}));

const manifest = {
	generatedAt: new Date().toISOString(),
	typescriptPct: 0.0,
	totalSourceBytes: totalBytes,
	breakdown
};

fs.writeFileSync(path.join(ROOT, 'lang-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.mkdirSync(path.join(ROOT, 'public'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'public', 'lang-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

console.log('✔ Zero TypeScript confirmed (0.0%). Stack A proportions:');
for (const b of breakdown) {
	console.log(`  - ${b.language.padEnd(11)} ${String(b.pct).padStart(6)}% (${b.bytes} B across ${b.files} files)`);
}
