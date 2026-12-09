import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

/**
 * Pure ES2024 plugin allowing direct `.glsl` imports as shader strings.
 * Also works alongside `?raw` imports.
 */
function glslLoaderPlugin() {
	return {
		name: 'note-atlas-glsl-loader',
		transform(code, id) {
			if (id.endsWith('.glsl')) {
				return {
					code: `export default ${JSON.stringify(code)};`,
					map: null
				};
			}
			return null;
		}
	};
}

export default defineConfig({
	plugins: [glslLoaderPlugin(), sveltekit()],
	server: {
		host: '0.0.0.0',
		port: 5173,
		allowedHosts: true,
		proxy: {
			'/api': {
				target: 'http://127.0.0.1:8000',
				changeOrigin: true,
				configure: (proxy) => {
					proxy.on('error', (_err, _req, res) => {
						if (res && !res.headersSent) {
							res.writeHead(503, { 'Content-Type': 'application/json' });
							res.end(
								JSON.stringify({
									ok: false,
									offline: true,
									message: 'Python collaboration server offline — local-first CRDT mode active.'
								})
							);
						}
					});
				}
			}
		}
	},
	preview: {
		host: '0.0.0.0',
		port: 4173,
		allowedHosts: true
	},
	build: {
		target: 'es2022',
		sourcemap: false
	}
});
