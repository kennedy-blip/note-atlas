#version 300 es
precision highp float;

// NOTE-ATLAS GPU Knowledge Graph Shader (WebGL2)
// Supports two render passes controlled by `v_mode`:
//   v_mode < 0.5  -> Node SDF disc + cluster tint + orphan amber pulse + hover/active multi-ring halo
//   v_mode >= 0.5 -> Directed edge beam with directional traveling synapse packet

in vec2 v_local;
in vec3 v_color;
in float v_state; // 0=normal, 1=orphan, 2=active/selected, 3=hovered
in float v_mode;
in float v_progress;

uniform float u_time;
uniform float u_zoom;
uniform float u_theme_mode;

out vec4 fragColor;

float sdCircle(vec2 p, float r) {
	return length(p) - r;
}

float ringMask(float dist, float radius, float thickness, float aa) {
	return (1.0 - smoothstep(thickness - aa, thickness + aa, abs(dist - radius)));
}

void main() {
	if (v_mode >= 0.5) {
		// Edge pass: anti-aliased tapered ribbon + directional traveling pulse packet
		float edgeFade = 1.0 - smoothstep(0.28, 1.0, abs(v_local.y));
		float packet = exp(-pow(fract(v_progress - u_time * 0.35) - 0.5, 2.0) * 32.0);
		float wave = 0.62 + 0.38 * sin(v_progress * 10.0 - u_time * 2.4);
		float endpointFade = smoothstep(0.0, 0.08, v_progress) * (1.0 - smoothstep(0.92, 1.0, v_progress));

		float alpha = edgeFade * endpointFade * (0.22 + 0.35 * v_state) * wave;
		alpha += edgeFade * packet * (0.18 + 0.35 * v_state);

		vec3 edgeCol = mix(v_color, vec3(1.0), packet * 0.45);
		if (u_theme_mode >= 1.5 && u_theme_mode < 2.5) {
			edgeCol = mix(vec3(0.82, 0.25, 0.0), vec3(1.0, 0.48, 0.1), packet);
		}
		fragColor = vec4(edgeCol, clamp(alpha, 0.0, 0.94));
		return;
	}

	// Node SDF pass
	float d = length(v_local);
	if (d > 1.0) discard;

	float aa = max(0.022, 0.055 / max(u_zoom, 0.4));
	float core = 1.0 - smoothstep(0.42 - aa, 0.45 + aa, d);
	float innerSpec = exp(-length(v_local - vec2(-0.14, -0.14)) * 6.5) * core * 0.42;

	float outerRing = ringMask(d, 0.64, 0.065, aa);
	float subtleOrbit = ringMask(d, 0.82, 0.03, aa);
	float halo = exp(-d * 3.15) * 0.58;

	vec3 col = v_color;
	if (u_theme_mode >= 1.5 && u_theme_mode < 2.5) {
		col = mix(vec3(0.55, 0.16, 0.0), vec3(1.0, 0.45, 0.1), core);
	}

	float isOrphan = step(0.5, v_state) * (1.0 - step(1.5, v_state));
	float isActive = step(1.5, v_state);
	float isHovered = step(2.5, v_state);
	float pulse = 0.62 + 0.38 * sin(u_time * 3.2);

	vec3 ringColor = isOrphan > 0.5
		? vec3(1.0, 0.52, 0.18)
		: mix(col, vec3(1.0), 0.58);

	float ringAlpha = outerRing * (isActive * 0.96 + isOrphan * 0.78 * pulse + 0.14);
	ringAlpha += subtleOrbit * (isHovered * 0.65 + isActive * 0.35);

	vec3 finalRgb = (col * core + vec3(innerSpec))
		+ ringColor * ringAlpha
		+ col * halo * (0.45 + 0.55 * isActive);

	float finalAlpha = clamp(core + ringAlpha + halo * (0.5 + 0.4 * isActive), 0.0, 1.0);
	fragColor = vec4(finalRgb, finalAlpha);
}
