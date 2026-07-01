import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import * as React from 'react';
import CrazyGLWrapper, { useContent, useHeroAnimationFrame, useHeroReady } from '@crazygl/core';
import metadata from './metadata.json';
import './style.css';
/* ─────────────────────────────────────────────────────────────────────────
   Liquid Chrome Waves — undulating mirror lit by procedural studio HDRI.

   Physics statement
     The screen is a tilted chrome plane viewed in forward perspective.
     A height field made of six dispersive directional waves displaces
     the surface; the gradient gives a normal at each fragment, and we
     reflect the view ray across that normal into a procedural studio
     environment map. Studio = vertical-only sky gradient + scattered
     softbox blobs, never continuous horizontal bands (those would be
     equator-stretched into stripes by the equirectangular projection).

     Phase speeds follow deep-water dispersion (ω = √k) so longer waves
     genuinely move faster than short ones, which is what reads as a
     "real liquid surface" instead of a noise field.

   Coordinate spaces
     fragUV — aspect-corrected centred [-aspect/2..aspect/2] × [-0.5..0.5]
     wave-p — fragUV * (3/scale), used as the input to the wave field
     env UV — equirectangular: longitude→U, latitude→V
   ───────────────────────────────────────────────────────────────────────── */
const VERT = `#version 300 es
in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;
const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2  u_resolution;
uniform float u_time;
uniform vec2  u_input;
uniform float u_inputActive;

uniform sampler2D u_envMap;
uniform vec3  u_metalTint;
uniform float u_amp;
uniform float u_scale;
uniform float u_speed;
uniform float u_envRotation;
uniform float u_horizonTilt;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

// Six directional waves. The crest profile gets sharpened with a power
// curve so wavelets don't read like sine waves on chrome (which would
// look like a dishwasher's flat ribbed bottom). Returning just height —
// gradient is taken with finite differences below.
float waveH(vec2 p) {
	float h = 0.0;
	float t = u_time * u_speed;

	vec2 dirs[6];
	dirs[0] = normalize(vec2( 1.00,  0.45));
	dirs[1] = normalize(vec2(-0.70,  1.00));
	dirs[2] = normalize(vec2( 0.55, -0.90));
	dirs[3] = normalize(vec2(-1.00, -0.30));
	dirs[4] = normalize(vec2( 0.30,  1.00));
	dirs[5] = normalize(vec2( 0.85, -0.60));

	float k = 0.55;
	float amp = 1.0;
	for (int i = 0; i < 5; i++) {
		float omega = sqrt(k) * 0.7;
		float phase = dot(dirs[i], p) * k - omega * t;
		float w = 0.5 + 0.5 * cos(phase);
		w = pow(w, 1.6);
		h += amp * (w * 2.0 - 1.0);
		k   *= 1.95;
		amp *= 0.50;
	}
	return h * u_amp * 0.65;
}

vec3 surfaceNormal(vec2 p) {
	float e = 0.012;
	float hL = waveH(p - vec2(e, 0.0));
	float hR = waveH(p + vec2(e, 0.0));
	float hD = waveH(p - vec2(0.0, e));
	float hU = waveH(p + vec2(0.0, e));
	vec3 dx = vec3(2.0 * e, hR - hL, 0.0);
	vec3 dz = vec3(0.0, hU - hD, 2.0 * e);
	return normalize(cross(dz, dx));
}

// Equirectangular environment lookup. lon = atan2(z, x), lat = asin(y).
// Rotation lets the user spin the studio around the vertical axis.
vec3 sampleEnv(vec3 dir) {
	float lon = atan(dir.z, dir.x) + u_envRotation;
	float lat = asin(clamp(dir.y, -1.0, 1.0));
	vec2 uv = vec2(lon / TAU + 0.5, 1.0 - (lat / PI + 0.5));
	return texture(u_envMap, uv).rgb;
}

void main() {
	vec2 res = u_resolution;
	vec2 fragUV = (gl_FragCoord.xy - 0.5 * res) / min(res.x, res.y);

	// Wave-space sample point. Pointer parallax shifts the field a little.
	vec2 p = fragUV * (3.0 / max(u_scale, 0.05));
	if (u_inputActive > 0.5) {
		p += (u_input - 0.5) * 1.6;
	}

	vec3 normal = surfaceNormal(p);

	// Camera-to-surface direction. horizonTilt controls how face-on the
	// plane is — higher = more horizon visible, more vertical stretching.
	vec3 view = normalize(vec3(fragUV.x, u_horizonTilt, -1.0));

	// Reflect view across normal, sample env.
	vec3 reflDir = reflect(-view, normal);
	vec3 refl = sampleEnv(reflDir);

	// Chromatic dispersion at the rim — slight per-channel variation
	// of the reflected ray gives chrome that polished-mirror-glow.
	vec3 envR = sampleEnv(reflect(-view, normalize(normal + vec3(0.012, 0.0, 0.0))));
	vec3 envB = sampleEnv(reflect(-view, normalize(normal - vec3(0.012, 0.0, 0.0))));
	float ndv = max(0.0, dot(normal, view));
	float fres = pow(1.0 - ndv, 5.0);
	refl = mix(refl, vec3(envR.r, refl.g, envB.b), fres * 0.45);

	// Pure mirror tinted by the chrome colour.
	vec3 col = refl * u_metalTint;

	// HDR boost — studio canvas textures cap at 1.0 but real HDRI has
	// values >> 1. Boost the brightest reflections so the surface punches.
	float refLum = dot(refl, vec3(0.299, 0.587, 0.114));
	col += refl * u_metalTint * pow(refLum, 4.0) * 0.8;

	// Phong specular sun — a hot spike riding wave tips.
	vec3 sunDir = normalize(vec3(0.30, 0.75, 0.45));
	vec3 H = normalize(view + sunDir);
	float spec = pow(max(0.0, dot(normal, H)), 220.0);
	col += vec3(1.0, 0.95, 0.85) * spec * 1.6;

	// Faint Fresnel rim — emphasises silhouette curvature on the deepest
	// troughs where the chrome catches studio fill.
	col += vec3(0.6, 0.78, 1.0) * fres * 0.10;

	// Vignette + grain.
	float r = length(fragUV);
	col *= 1.0 - smoothstep(0.65, 1.45, r) * 0.45;
	uvec2 g = uvec2(gl_FragCoord.xy) ^ uvec2(uint(u_time * 71.41));
	g = g * 1664525u + 1013904223u;
	g.x += g.y * 1664525u; g.y += g.x * 1664525u; g ^= (g >> 16u);
	col += (float(g.x & 0xFFu) / 255.0 - 0.5) * 0.012;

	outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;
function makeProceduralEnv(top, bot, sun, rim) {
    const W = 2048, H = 1024;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const ctx = cv.getContext('2d');
    // Pure vertical gradient — no horizontal bands (those would project
    // as equator-stretched stripes on the surface).
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, top);
    sky.addColorStop(0.55, mixHex(top, bot, 0.5));
    sky.addColorStop(1, bot);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    // A single dominant softbox + a broad rim wash on the opposite side.
    // The chrome reflects these as long, warped streaks that *feel* like
    // liquid metal, instead of a dot screen of bright spots.
    const lights = [
        [W * 0.28, H * 0.30, 1100, sun, 0.95],
        [W * 0.72, H * 0.50, 900, rim, 0.55],
    ];
    for (const [x, y, r, color, alpha] of lights) {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, withAlpha(color, alpha));
        g.addColorStop(0.45, withAlpha(color, alpha * 0.4));
        g.addColorStop(1, withAlpha(color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
    }
    // Hot core inside the sun.
    const sunX = W * 0.18, sunY = H * 0.22;
    const core = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, 80);
    core.addColorStop(0, '#ffffff');
    core.addColorStop(0.6, sun);
    core.addColorStop(1, withAlpha(sun, 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 80, 0, Math.PI * 2);
    ctx.fill();
    return cv;
}
function withAlpha(hex, a) {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(full, 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`;
}
function mixHex(a, b, t) {
    const pa = a.replace('#', '');
    const pb = b.replace('#', '');
    const fa = pa.length === 3 ? pa.split('').map((c) => c + c).join('') : pa;
    const fb = pb.length === 3 ? pb.split('').map((c) => c + c).join('') : pb;
    const na = parseInt(fa, 16), nb = parseInt(fb, 16);
    const ar = (na >> 16) & 255, ag = (na >> 8) & 255, ab = na & 255;
    const br = (nb >> 16) & 255, bg = (nb >> 8) & 255, bb = nb & 255;
    const mr = Math.round(ar + (br - ar) * t);
    const mg = Math.round(ag + (bg - ag) * t);
    const mb = Math.round(ab + (bb - ab) * t);
    return `#${[mr, mg, mb].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
function parseHex(hex) {
    const h = hex.replace('#', '');
    const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(f, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
function compile(gl, t, s) {
    const sh = gl.createShader(t);
    gl.shaderSource(sh, s);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[chrome-waves]', gl.getShaderInfoLog(sh));
        throw new Error('compile');
    }
    return sh;
}
function ChromeWavesHero(props) {
    const { size, input, reducedMotion, environmentImage = 'https://crazygl.com/samples/hdri1.avif', envTopColor = '#dde7ff', envBottomColor = '#0a0d1a', sunColor = '#fff1d6', rimColor = '#ff7ab8', metalTint = '#ffffff', waveAmplitude = 0.5, waveScale = 1, speed = 0.6, envRotation = 0, horizonTilt = 0.55, } = props;
    const content = useContent(props);
    const [assetsReady, setAssetsReady] = React.useState(false);
    useHeroReady(props, { until: assetsReady });
    const canvasRef = React.useRef(null);
    const glRef = React.useRef(null);
    const programRef = React.useRef(null);
    const uRef = React.useRef({});
    const envTexRef = React.useRef(null);
    React.useEffect(() => {
        const c = canvasRef.current;
        if (!c)
            return;
        const gl = c.getContext('webgl2', { antialias: false, alpha: false });
        if (!gl)
            return;
        glRef.current = gl;
        try {
            const p = gl.createProgram();
            gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
            gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAG));
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS))
                throw new Error('link');
            programRef.current = p;
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(p, 'a_position');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            for (const n of ['u_resolution', 'u_time', 'u_input', 'u_inputActive', 'u_envMap', 'u_metalTint', 'u_amp', 'u_scale', 'u_speed', 'u_envRotation', 'u_horizonTilt']) {
                uRef.current[n] = gl.getUniformLocation(p, n);
            }
            gl.useProgram(p);
            gl.uniform1i(uRef.current.u_envMap, 0);
            envTexRef.current = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, envTexRef.current);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        }
        catch { }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    React.useEffect(() => {
        const c = canvasRef.current, gl = glRef.current;
        if (!c || !gl)
            return;
        const dpr = Math.min(size.dpr, 2);
        const w = Math.max(1, Math.floor(size.width * dpr));
        const h = Math.max(1, Math.floor(size.height * dpr));
        if (c.width !== w)
            c.width = w;
        if (c.height !== h)
            c.height = h;
        gl.viewport(0, 0, w, h);
    }, [size.width, size.height, size.dpr]);
    // Reload env tex on colour or image change.
    React.useEffect(() => {
        const gl = glRef.current;
        const tex = envTexRef.current;
        if (!gl || !tex)
            return;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        const fb = makeProceduralEnv(envTopColor, envBottomColor, sunColor, rimColor);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fb);
        if (environmentImage) {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                setAssetsReady(true);
            };
            img.onerror = () => {
                setAssetsReady(true);
            };
            img.src = environmentImage;
        }
        else {
            setAssetsReady(true);
        }
    }, [environmentImage, envTopColor, envBottomColor, sunColor, rimColor]);
    const eff = reducedMotion ? 0 : speed;
    useHeroAnimationFrame(props.rootRef, ({ elapsed }) => {
        const gl = glRef.current, p = programRef.current, c = canvasRef.current, tex = envTexRef.current;
        if (!gl || !p || !c || !tex)
            return;
        gl.useProgram(p);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        const u = uRef.current;
        const [tR, tG, tB] = parseHex(metalTint);
        gl.uniform2f(u.u_resolution, c.width, c.height);
        gl.uniform1f(u.u_time, elapsed);
        gl.uniform2f(u.u_input, input.x, 1 - input.y);
        gl.uniform1f(u.u_inputActive, input.active ? 1 : 0);
        gl.uniform3f(u.u_metalTint, tR, tG, tB);
        gl.uniform1f(u.u_amp, waveAmplitude);
        gl.uniform1f(u.u_scale, waveScale);
        gl.uniform1f(u.u_speed, eff);
        gl.uniform1f(u.u_envRotation, (envRotation * Math.PI) / 180);
        gl.uniform1f(u.u_horizonTilt, horizonTilt);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    return (_jsxs(_Fragment, { children: [_jsx("crazygl-stage", { style: { background: envBottomColor }, children: _jsx("canvas", { ref: canvasRef, className: "crazygl-chrome-waves-canvas", "aria-hidden": "true" }) }), _jsx("crazygl-content", { children: content.node })] }));
}
export default function ChromeWaves(props) {
    return _jsx(CrazyGLWrapper, { hero: ChromeWavesHero, metadata: metadata, ...props });
}
export { metadata };
