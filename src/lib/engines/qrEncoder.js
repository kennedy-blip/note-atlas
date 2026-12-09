/**
 * NOTE-ATLAS Pure ES2024 ISO/IEC 18004 QR Code Generator (Byte Mode, EC-M).
 * Generates scannable 2D boolean matrices for URLs, NOTE-ATLAS://v1 share codes,
 * and APK Download Hub QR codes completely offline with zero external libraries.
 */

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
	let x = 1;
	for (let i = 0; i < 255; i++) {
		GF_EXP[i] = x;
		GF_LOG[x] = i;
		x <<= 1;
		if (x & 0x100) x ^= 0x11d;
	}
	for (let i = 255; i < 512; i++) {
		GF_EXP[i] = GF_EXP[i - 255];
	}
})();

function gfMul(a, b) {
	if (a === 0 || b === 0) return 0;
	return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg) {
	let poly = [1];
	for (let i = 0; i < deg; i++) {
		const next = new Array(poly.length + 1).fill(0);
		const factor = GF_EXP[i];
		for (let j = 0; j < poly.length; j++) {
			next[j] ^= poly[j];
			next[j + 1] ^= gfMul(poly[j], factor);
		}
		poly = next;
	}
	return poly;
}

function rsRemainder(data, ecCount) {
	const gen = rsGeneratorPoly(ecCount);
	const res = new Uint8Array(data.length + ecCount);
	res.set(data);
	for (let i = 0; i < data.length; i++) {
		const coef = res[i];
		if (coef !== 0) {
			for (let j = 1; j < gen.length; j++) {
				res[i + j] ^= gfMul(gen[j], coef);
			}
		}
	}
	return res.slice(data.length);
}

// EC-M tables for QR Versions 1..12
const VERSION_SPECS = [
	null,
	{ size: 21, total: 26, data: 16, ecPerBlock: 10, blocks: [16], align: [] },
	{ size: 25, total: 44, data: 28, ecPerBlock: 16, blocks: [28], align: [6, 18] },
	{ size: 29, total: 70, data: 44, ecPerBlock: 26, blocks: [44], align: [6, 22] },
	{ size: 33, total: 100, data: 64, ecPerBlock: 18, blocks: [32, 32], align: [6, 26] },
	{ size: 37, total: 134, data: 86, ecPerBlock: 24, blocks: [43, 43], align: [6, 30] },
	{ size: 41, total: 172, data: 108, ecPerBlock: 16, blocks: [27, 27, 27, 27], align: [6, 34] },
	{ size: 45, total: 196, data: 124, ecPerBlock: 18, blocks: [31, 31, 31, 31], align: [6, 22, 38] },
	{ size: 49, total: 242, data: 154, ecPerBlock: 22, blocks: [38, 38, 39, 39], align: [6, 24, 42] },
	{ size: 53, total: 292, data: 182, ecPerBlock: 22, blocks: [36, 36, 36, 37, 37], align: [6, 26, 46] },
	{ size: 57, total: 346, data: 216, ecPerBlock: 26, blocks: [43, 43, 43, 43, 44], align: [6, 28, 50] },
	{ size: 61, total: 404, data: 254, ecPerBlock: 30, blocks: [50, 51, 51, 51, 51], align: [6, 30, 54] },
	{ size: 65, total: 466, data: 290, ecPerBlock: 22, blocks: [36, 36, 36, 36, 36, 36, 37, 37], align: [6, 32, 58] }
];

function chooseVersion(byteLen) {
	for (let v = 1; v < VERSION_SPECS.length; v++) {
		const countBits = v <= 9 ? 8 : 16;
		const bitCapacity = VERSION_SPECS[v].data * 8;
		if (4 + countBits + byteLen * 8 <= bitCapacity) {
			return v;
		}
	}
	return VERSION_SPECS.length - 1;
}

function buildDataCodewords(bytes, version) {
	const spec = VERSION_SPECS[version];
	const countBits = version <= 9 ? 8 : 16;
	const maxBytes = Math.floor((spec.data * 8 - 4 - countBits) / 8);
	const clamped = bytes.slice(0, maxBytes);

	const bits = [];
	const pushBits = (val, n) => {
		for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
	};

	// Byte mode 0100
	pushBits(0b0100, 4);
	pushBits(clamped.length, countBits);
	for (let i = 0; i < clamped.length; i++) pushBits(clamped[i], 8);

	const capBits = spec.data * 8;
	const termLen = Math.min(4, capBits - bits.length);
	pushBits(0, termLen);
	while (bits.length % 8 !== 0) bits.push(0);

	const out = new Uint8Array(spec.data);
	for (let i = 0; i < bits.length; i += 8) {
		let b = 0;
		for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
		out[i / 8] = b;
	}
	const padBytes = [0xec, 0x11];
	let pIdx = 0;
	for (let i = bits.length / 8; i < spec.data; i++) {
		out[i] = padBytes[pIdx++ & 1];
	}
	return out;
}

function interleaveBlocks(dataCodewords, spec) {
	const dataBlocks = [];
	const ecBlocks = [];
	let offset = 0;
	for (const len of spec.blocks) {
		const slice = dataCodewords.slice(offset, offset + len);
		dataBlocks.push(slice);
		ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
		offset += len;
	}

	const finalBytes = [];
	const maxDataLen = Math.max(...spec.blocks);
	for (let i = 0; i < maxDataLen; i++) {
		for (const blk of dataBlocks) {
			if (i < blk.length) finalBytes.push(blk[i]);
		}
	}
	for (let i = 0; i < spec.ecPerBlock; i++) {
		for (const ec of ecBlocks) {
			if (i < ec.length) finalBytes.push(ec[i]);
		}
	}
	return new Uint8Array(finalBytes);
}

function formatBitsM(mask) {
	// EC-M = 00
	const data = (0b00 << 3) | mask;
	let d = data << 10;
	const gen = 0b10100110111;
	for (let i = 14; i >= 10; i--) {
		if ((d >>> i) & 1) d ^= gen << (i - 10);
	}
	return ((data << 10) | d) ^ 0x5412;
}

function versionBits(version) {
	let d = version << 12;
	const gen = 0b1111100100101;
	for (let i = 17; i >= 12; i--) {
		if ((d >>> i) & 1) d ^= gen << (i - 12);
	}
	return (version << 12) | d;
}

function createMatrix(version) {
	const spec = VERSION_SPECS[version];
	const N = spec.size;
	const modules = Array.from({ length: N }, () => new Uint8Array(N)); // 0=empty,1=white,2=black
	const isFunction = Array.from({ length: N }, () => new Uint8Array(N));

	const setFn = (r, c, black) => {
		if (r < 0 || r >= N || c < 0 || c >= N) return;
		modules[r][c] = black ? 2 : 1;
		isFunction[r][c] = 1;
	};

	const drawFinder = (r0, c0) => {
		for (let dr = -1; dr <= 7; dr++) {
			for (let dc = -1; dc <= 7; dc++) {
				const r = r0 + dr;
				const c = c0 + dc;
				if (r < 0 || r >= N || c < 0 || c >= N) continue;
				const inBorder = dr === -1 || dr === 7 || dc === -1 || dc === 7;
				const black =
					!inBorder &&
					(dr === 0 ||
						dr === 6 ||
						dc === 0 ||
						dc === 6 ||
						(dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
				setFn(r, c, black);
			}
		}
	};

	drawFinder(0, 0);
	drawFinder(0, N - 7);
	drawFinder(N - 7, 0);

	// Timing patterns
	for (let i = 8; i < N - 8; i++) {
		const black = i % 2 === 0;
		setFn(6, i, black);
		setFn(i, 6, black);
	}

	// Dark module
	setFn(N - 8, 8, true);

	// Alignment patterns
	const coords = spec.align;
	for (const r of coords) {
		for (const c of coords) {
			if (isFunction[r][c]) continue;
			for (let dr = -2; dr <= 2; dr++) {
				for (let dc = -2; dc <= 2; dc++) {
					const black = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
					setFn(r + dr, c + dc, black);
				}
			}
		}
	}

	// Reserve format info zones
	for (let i = 0; i < 9; i++) {
		if (i !== 6) {
			isFunction[8][i] = 1;
			isFunction[i][8] = 1;
		}
	}
	for (let i = N - 8; i < N; i++) {
		isFunction[8][i] = 1;
		isFunction[i][8] = 1;
	}

	// Version info for >= 7
	if (version >= 7) {
		const vBits = versionBits(version);
		for (let i = 0; i < 18; i++) {
			const bit = ((vBits >>> i) & 1) === 1;
			const a = Math.floor(i / 3);
			const b = N - 11 + (i % 3);
			setFn(a, b, bit);
			setFn(b, a, bit);
		}
	}

	return { N, modules, isFunction };
}

function placeDataAndMask(N, baseModules, isFunction, codewords, maskPattern) {
	const grid = baseModules.map((row) => new Uint8Array(row));
	const totalBits = codewords.length * 8;
	let bitIdx = 0;
	let dirUp = true;

	const maskFn = (r, c) => {
		switch (maskPattern) {
			case 0:
				return (r + c) % 2 === 0;
			case 1:
				return r % 2 === 0;
			case 2:
				return c % 3 === 0;
			case 3:
				return (r + c) % 3 === 0;
			case 4:
				return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
			case 5:
				return ((r * c) % 2) + ((r * c) % 3) === 0;
			case 6:
				return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
			case 7:
				return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
			default:
				return false;
		}
	};

	for (let right = N - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let step = 0; step < N; step++) {
			const r = dirUp ? N - 1 - step : step;
			for (let colOffset = 0; colOffset < 2; colOffset++) {
				const c = right - colOffset;
				if (isFunction[r][c]) continue;
				let bit = 0;
				if (bitIdx < totalBits) {
					bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
					bitIdx++;
				}
				if (maskFn(r, c)) bit ^= 1;
				grid[r][c] = bit ? 2 : 1;
			}
		}
		dirUp = !dirUp;
	}

	// Write format bits
	const fmt = formatBitsM(maskPattern);
	for (let i = 0; i <= 5; i++) {
		const b = ((fmt >>> i) & 1) ? 2 : 1;
		grid[8][i] = b;
		grid[N - 1 - i][8] = b;
	}
	grid[8][7] = ((fmt >>> 6) & 1) ? 2 : 1;
	grid[N - 7][8] = ((fmt >>> 6) & 1) ? 2 : 1;
	grid[8][8] = ((fmt >>> 7) & 1) ? 2 : 1;
	grid[8][N - 8] = ((fmt >>> 7) & 1) ? 2 : 1;
	grid[7][8] = ((fmt >>> 8) & 1) ? 2 : 1;
	grid[8][N - 7] = ((fmt >>> 8) & 1) ? 2 : 1;
	for (let i = 9; i < 15; i++) {
		const b = ((fmt >>> i) & 1) ? 2 : 1;
		grid[14 - i][8] = b;
		grid[8][N - 15 + i] = b;
	}

	return grid;
}

function penaltyScore(grid, N) {
	let score = 0;
	for (let r = 0; r < N; r++) {
		let run = 1;
		for (let c = 1; c < N; c++) {
			if (grid[r][c] === grid[r][c - 1]) {
				run++;
				if (run === 5) score += 3;
				else if (run > 5) score += 1;
			} else {
				run = 1;
			}
		}
	}
	for (let c = 0; c < N; c++) {
		let run = 1;
		for (let r = 1; r < N; r++) {
			if (grid[r][c] === grid[r - 1][c]) {
				run++;
				if (run === 5) score += 3;
				else if (run > 5) score += 1;
			} else {
				run = 1;
			}
		}
	}
	for (let r = 0; r < N - 1; r++) {
		for (let c = 0; c < N - 1; c++) {
			const v = grid[r][c];
			if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
				score += 3;
			}
		}
	}
	return score;
}

/**
 * Encode `text` into a QR code module matrix (`boolean[][]`) at Error Correction Level M.
 * @param {string} text
 * @returns {{ version: number, size: number, ecLevel: 'M', matrix: boolean[][] }}
 */
export function encodeQrMatrix(text) {
	const bytes = new TextEncoder().encode(String(text || 'https://note-atlas.local'));
	const version = chooseVersion(bytes.length);
	const spec = VERSION_SPECS[version];
	const data = buildDataCodewords(bytes, version);
	const codewords = interleaveBlocks(data, spec);
	const { N, modules, isFunction } = createMatrix(version);

	let bestGrid = null;
	let bestScore = Infinity;
	for (let mask = 0; mask < 8; mask++) {
		const candidate = placeDataAndMask(N, modules, isFunction, codewords, mask);
		const sc = penaltyScore(candidate, N);
		if (sc < bestScore) {
			bestScore = sc;
			bestGrid = candidate;
		}
	}

	const matrix = bestGrid.map((row) => Array.from(row, (v) => v === 2));
	return {
		version,
		size: N,
		ecLevel: 'M',
		matrix
	};
}
