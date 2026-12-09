#version 300 es
precision highp float;

// NOTE-ATLAS Telemetry-Reactive Glass Underlay Shader (WebGL2)
// Reacts to:
// - u_accent: current page accent RGB
// - u_typing_cadence: smoothed typing WPM/cadence [0..1] modulating flow speed & caustics
// - u_focus: Zen Writer dimmer [0..1]
// - u_theme_mode: 0=Obsidian, 1=Daylight Frost, 2=Darkroom 620nm (#FF5B00), 3=Eco-Glass
// - u_pointer: normalized cursor / gyroscope light origin [0..1]

uniform float u_time;
uniform vec2 u_resolution;
uniform vec3 u_accent;
uniform float u_typing_cadence;
uniform float u_focus;
uniform float u_theme_mode;
uniform vec2 u_pointer;

out vec4 fragColor;

float hash21(vec2 p) {
	p = fract(p * vec2(123.34, 456.21));
	p += dot(p, p + 45.32);
	return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
	vec2 i = floor(p);
	vec2 f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	float a = hash21(i);
	float b = hash21(i + vec2(1.0, 0.0));
	float c = hash21(i + vec2(0.0, 1.0));
	float d = hash21(i + vec2(1.0, 1.0));
	return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
	float v = 0.0;
	float amp = 0.5;
	mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
	for (int i = 0; i < 5; i++) {
		v += amp * valueNoise(p);
		p = rot * p * 2.04 + vec2(1.7, 9.2);
		amp *= 0.5;
	}
	return v;
}

float causticRidge(vec2 p, float t) {
	float w1 = sin(p.x * 3.8 + t * 0.9 + cos(p.y * 2.6 - t * 0.6));
	float w2 = cos(p.y * 4.2 - t * 0.7 + sin(p.x * 2.9 + t * 0.5));
	float r = 1.0 - abs(w1 + w2) * 0.5;
	return pow(clamp(r, 0.0, 1.0), 3.0);
}

void main() {
	vec2 uv = gl_FragCoord.xy / max(u_resolution, vec2(1.0));
	float aspect = u_resolution.x / max(u_resolution.y, 1.0);
	vec2 st = (uv - 0.5) * vec2(aspect, 1.0);

	// Typing cadence drives organic ink-in-water turbulence & caustic waves
	float cadence = clamp(u_typing_cadence, 0.0, 1.0);
	float speed = 0.07 + cadence * 0.44;
	float t = u_time * speed;

	vec2 lightPos = (u_pointer - 0.5) * vec2(aspect, 1.0);
	vec2 lightVec = st - lightPos;
	float lightDist = length(lightVec);
	vec2 refractDir = lightDist > 0.001 ? normalize(lightVec) : vec2(0.0);

	// Subtle glass dispersion along pointer vector
	float disp = 0.022 * exp(-lightDist * 1.8);
	vec2 q = vec2(
		fbm(st * 2.1 + vec2(t * 0.4, -t * 0.3)),
		fbm(st * 2.1 + vec2(5.2 - t * 0.25, 1.3 + t * 0.35))
	);
	float flowR = fbm((st + refractDir * disp) * 2.5 + q * 1.4 + vec2(t * 0.18));
	float flowG = fbm(st * 2.5 + q * 1.4 + vec2(t * 0.18));
	float flowB = fbm((st - refractDir * disp) * 2.5 + q * 1.4 + vec2(t * 0.18));

	float caustic = causticRidge(st * 1.8 + q * 0.85, t) * (0.04 + cadence * 0.08);
	float specular = exp(-lightDist * 2.5) * 0.26;
	float fresnelRim = smoothstep(0.35, 1.15, lightDist) * 0.08;

	// Subtle ink-paper micro-fiber grain
	float paperGrain = (hash21(gl_FragCoord.xy + fract(u_time) * 13.0) - 0.5) * 0.014;

	vec3 baseBg = vec3(0.043, 0.051, 0.078);
	vec3 secondary = u_accent * 0.44 + vec3(0.11, 0.14, 0.26);
	vec3 glow = u_accent;
	vec3 flowRgb = vec3(flowR, flowG, flowB);

	if (u_theme_mode > 0.5 && u_theme_mode < 1.5) {
		// Daylight Frost
		baseBg = vec3(0.955, 0.968, 0.988);
		secondary = mix(vec3(0.83, 0.89, 0.97), u_accent, 0.24);
		glow = mix(vec3(0.74, 0.84, 0.98), u_accent, 0.48);
		paperGrain *= 0.5;
	} else if (u_theme_mode >= 1.5 && u_theme_mode < 2.5) {
		// Darkroom Writer (~620nm amber/red strictly in #FF5B00 family)
		baseBg = vec3(0.032, 0.008, 0.001);
		secondary = vec3(0.26, 0.068, 0.0);
		glow = vec3(1.0, 0.357, 0.0);
		flowRgb = vec3(flowG * 1.05, flowG * 0.42, 0.0);
		specular *= 0.65;
	} else if (u_theme_mode >= 2.5) {
		// Eco-Glass low-GPU matte fallback
		baseBg = vec3(0.075, 0.082, 0.105);
		secondary = vec3(0.11, 0.125, 0.16);
		flowRgb = vec3(0.35);
		caustic = 0.0;
		specular *= 0.22;
	}

	vec3 col = mix(baseBg, secondary, smoothstep(0.16, 0.88, flowRgb) * 0.56);
	col += glow * (pow(flowG, 2.15) * (0.14 + cadence * 0.17) + specular + caustic + fresnelRim);
	col += vec3(paperGrain);

	// Subtle ink paper vignette & Zen Writer breathing dimmer
	float vignette = 1.0 - smoothstep(0.45, 1.38, length(st));
	col *= mix(0.76, 1.03, vignette);

	float zenBreath = 1.0 - 0.06 * sin(u_time * 0.85) * clamp(u_focus, 0.0, 1.0);
	float focusDim = mix(1.0, 0.32, clamp(u_focus, 0.0, 1.0)) * zenBreath;
	if (u_theme_mode > 0.5 && u_theme_mode < 1.5) {
		col = mix(vec3(0.93, 0.94, 0.96), col, focusDim);
	} else {
		col *= focusDim;
	}

	// Enforce 620nm red/amber safety in Darkroom mode
	if (u_theme_mode >= 1.5 && u_theme_mode < 2.5) {
		col.b = min(col.b, 0.02);
		col.g = min(col.g, col.r * 0.46);
	}

	fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
