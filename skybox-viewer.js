// Look around inside a Quake skybox. Shared by the Skyboxes page and the PAK Tool.
// TGA files also need tga-js (TgaLoader) on the page.

// How each side faces the viewer, in Quake's coordinates (x forward, y left, z up).
// s runs left to right across the picture and t bottom to top, both from -1 to 1.
const SKYBOX_SIDES = {
    rt: (s, t) => [1, -s, t],
    bk: (s, t) => [s, 1, t],
    lf: (s, t) => [-1, s, t],
    ft: (s, t) => [-s, -1, t],
    up: (s, t) => [-t, -s, 1],
    dn: (s, t) => [t, -s, -1]
};

/**
 * Find complete skyboxes in a list of files.
 * @param {Array} files
 * @param {Function} getPath Returns a file's name or path.
 * @return {Array} { name, sides }, where name is the path without the side and extension,
 *     and sides holds the file for each of rt, bk, lf, ft, up and dn.
 */
function findSkyboxes(files, getPath) {
    const found = new Map();
    files.forEach((file) => {
        const match = /^(.+)(rt|bk|lf|ft|up|dn)\.(tga|png|jpe?g)$/i.exec(getPath(file));
        if (!match) return;
        const key = match[1].toLowerCase();
        const side = match[2].toLowerCase();
        if (!found.has(key)) found.set(key, { name: match[1], sides: {} });
        const { sides } = found.get(key);
        sides[side] = sides[side] || file;
    });
    return Array.from(found.values()).filter(({ sides }) => Object.keys(sides).length === 6);
}

async function decodeSkyboxSide(path, arrayBuffer) {
    if (/\.tga$/i.test(path)) {
        const tga = new TgaLoader();
        tga.load(new Uint8Array(arrayBuffer));
        return tga.getImageData();
    }
    return createImageBitmap(new Blob([arrayBuffer]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/**
 * Open the viewer.
 * @param {String} title
 * @param {Object} paths File name or path for each side.
 * @param {Function} loadSide Called with a side and an AbortSignal; returns a promise of its ArrayBuffer.
 */
async function openSkyboxViewer(title, paths, loadSide) {
    const dialog = document.createElement('dialog');
    dialog.style.cssText = 'width: 90vw; height: 85vh; max-width: none; max-height: none; box-sizing: border-box; ' +
        'padding: 0; border: 1px solid #585858; background: #111; color: #ddd; overflow: hidden; ' +
        'font: 14px Arial, sans-serif';

    const canvas = document.createElement('canvas');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', `Inside the skybox ${title}. Drag or use the arrow keys to look around.`);
    canvas.style.cssText = 'display: block; width: 100%; height: 100%; cursor: grab; touch-action: none; outline: none';

    const caption = document.createElement('div');
    caption.style.cssText = 'position: absolute; left: 10px; top: 10px; padding: 6px 10px; ' +
        'background: rgba(0, 0, 0, 0.65); pointer-events: none';
    caption.setAttribute('role', 'status');

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.textContent = 'Close';
    closeButton.style.cssText = 'position: absolute; right: 10px; top: 10px; padding: 6px 12px; cursor: pointer; ' +
        'border: 1px solid #585858; background: #2b2b2b; color: #ddd';
    closeButton.addEventListener('click', () => dialog.close());

    dialog.append(canvas, caption, closeButton);
    document.body.appendChild(dialog);

    const loading = new AbortController();
    let gl = null;
    dialog.addEventListener('close', () => {
        loading.abort();
        const context = gl && gl.getExtension('WEBGL_lose_context');
        if (context) context.loseContext(); // frees the pictures' memory now
        dialog.remove();
    });
    dialog.showModal();

    try {
        let loaded = 0;
        const showProgress = () => { caption.textContent = `${title}: loading ${loaded} of 6…`; };
        showProgress();
        const pictures = {};
        await Promise.all(Object.keys(SKYBOX_SIDES).map(async (side) => {
            pictures[side] = await decodeSkyboxSide(paths[side], await loadSide(side, loading.signal));
            loaded++;
            if (!loading.signal.aborted) showProgress();
        }));
        if (loading.signal.aborted) return;

        gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
        if (!gl) throw new Error('This browser has WebGL 2 turned off.');
        startSkyboxView(gl, canvas, dialog, pictures);
        caption.textContent = `${title} – drag to look, scroll to zoom`;
        canvas.focus();
    } catch (error) {
        if (loading.signal.aborted) return;
        loading.abort();
        console.error(`Unable to show skybox ${title}:`, error);
        caption.textContent = `Unable to show ${title}. ${error.message}`;
    }
}

function startSkyboxView(gl, canvas, dialog, pictures) {
    const addShader = (program, type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
    };
    const program = gl.createProgram();
    addShader(program, gl.VERTEX_SHADER, `#version 300 es
        in vec3 direction;
        in vec2 uv;
        uniform vec3 right, up, forward;
        uniform vec2 zoom;
        out vec2 pictureUv;
        void main() {
            pictureUv = uv;
            gl_Position = vec4(dot(direction, right) * zoom.x, dot(direction, up) * zoom.y, 0.0, dot(direction, forward));
        }`);
    addShader(program, gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        in vec2 pictureUv;
        uniform sampler2D picture;
        out vec4 color;
        void main() { color = vec4(texture(picture, pictureUv).rgb, 1.0); }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || 'WebGL could not start.');
    }
    gl.useProgram(program);

    // Four corners a side: direction x, y, z, then picture u, v
    const corners = [];
    const textures = Object.keys(SKYBOX_SIDES).map((side) => {
        [[-1, 1], [-1, -1], [1, 1], [1, -1]].forEach(([s, t]) => {
            corners.push(...SKYBOX_SIDES[side](s, t), (s + 1) / 2, (1 - t) / 2);
        });

        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pictures[side]);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return texture;
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(corners), gl.STATIC_DRAW);
    [['direction', 3, 0], ['uv', 2, 12]].forEach(([name, size, offset]) => {
        const location = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 20, offset);
    });

    const uniform = (name) => gl.getUniformLocation(program, name);
    const uniforms = { right: uniform('right'), up: uniform('up'), forward: uniform('forward'), zoom: uniform('zoom') };
    const view = { yaw: 0, pitch: 0, fov: 90 }; // degrees
    let frame = 0;

    const draw = () => {
        frame = 0;
        const ratio = window.devicePixelRatio || 1;
        const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
        const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT);

        const yaw = view.yaw * Math.PI / 180;
        const pitch = view.pitch * Math.PI / 180;
        const zoom = 1 / Math.tan(view.fov * Math.PI / 360);
        gl.uniform3f(uniforms.forward, Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch));
        gl.uniform3f(uniforms.right, Math.sin(yaw), -Math.cos(yaw), 0);
        gl.uniform3f(uniforms.up, -Math.sin(pitch) * Math.cos(yaw), -Math.sin(pitch) * Math.sin(yaw), Math.cos(pitch));
        // fov is measured across the longer side of the window
        const longest = Math.max(width, height);
        gl.uniform2f(uniforms.zoom, zoom * longest / width, zoom * longest / height);
        textures.forEach((texture, i) => {
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.drawArrays(gl.TRIANGLE_STRIP, i * 4, 4);
        });
    };
    const requestDraw = () => { frame = frame || requestAnimationFrame(draw); };
    const turn = (yaw, pitch) => {
        view.yaw = (view.yaw + yaw) % 360;
        view.pitch = Math.max(-90, Math.min(90, view.pitch + pitch));
        requestDraw();
    };

    canvas.addEventListener('pointerdown', (event) => {
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor = 'grabbing';
    });
    canvas.addEventListener('pointermove', (event) => {
        if (!canvas.hasPointerCapture(event.pointerId)) return;
        const degreesPerPixel = view.fov / Math.max(canvas.clientWidth, canvas.clientHeight);
        turn(event.movementX * degreesPerPixel, event.movementY * degreesPerPixel);
    });
    canvas.addEventListener('lostpointercapture', () => { canvas.style.cursor = 'grab'; });
    canvas.addEventListener('wheel', (event) => {
        event.preventDefault();
        view.fov = Math.max(30, Math.min(120, view.fov * Math.exp(event.deltaY * 0.001)));
        requestDraw();
    }, { passive: false });
    canvas.addEventListener('keydown', (event) => {
        const step = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[event.key];
        if (!step) return;
        event.preventDefault();
        turn(...step);
    });

    const resizeObserver = new ResizeObserver(requestDraw);
    resizeObserver.observe(canvas);
    dialog.addEventListener('close', () => {
        resizeObserver.disconnect();
        cancelAnimationFrame(frame);
    });
    requestDraw();
}
