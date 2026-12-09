import adapterVercel from '@sveltejs/adapter-vercel';
import adapterStatic from '@sveltejs/adapter-static';

const isCapacitor = process.env.BUILD_TARGET === 'capacitor';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: isCapacitor
			? adapterStatic({
					pages: 'build',
					assets: 'build',
					fallback: 'index.html',
					precompress: false,
					strict: false
				})
			: adapterVercel(),
		files: {
			assets: 'public'
		},
		csrf: {
			trustedOrigins: ['*']
		}
	}
};

export default config;
